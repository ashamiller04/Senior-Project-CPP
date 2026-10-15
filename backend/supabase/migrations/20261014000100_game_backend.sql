begin;

-- Keep solutions outside the Data API.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Student' check (char_length(display_name) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.games (
  id text primary key check (id ~ '^[a-z][a-z0-9-]{1,63}$'),
  title text not null check (char_length(title) between 1 and 100),
  description text not null default '',
  status text not null default 'planned' check (status in ('active', 'planned')),
  grader_key text check (grader_key ~ '^[a-z][a-z0-9-]{1,63}$'),
  sort_order integer not null default 0,
  check (status <> 'active' or grader_key is not null)
);

create table public.levels (
  id text not null check (id ~ '^[a-z][a-z0-9-]{1,63}$'),
  version integer not null check (version > 0),
  game_id text not null references public.games(id),
  title text not null check (char_length(title) between 1 and 120),
  status text not null default 'draft' check (status in ('draft', 'published', 'retired')),
  sort_order integer not null default 0,
  public_config jsonb not null check (jsonb_typeof(public_config) = 'object'),
  revision uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (id, version),
  unique (id, version, game_id)
);
create unique index levels_one_published_version on public.levels(id) where status = 'published';
create index levels_catalog on public.levels(game_id, status, sort_order);

create table private.level_solutions (
  level_id text not null,
  level_version integer not null,
  solution jsonb not null check (jsonb_typeof(solution) = 'object'),
  primary key (level_id, level_version),
  foreign key (level_id, level_version) references public.levels(id, version) on delete cascade
);

create table public.attempts (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  game_id text not null,
  level_id text not null,
  level_version integer not null,
  level_revision uuid not null,
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  answer jsonb not null check (jsonb_typeof(answer) = 'object' and pg_column_size(answer) <= 32768),
  score integer not null check (score between 0 and 100),
  correct boolean not null,
  result jsonb not null check (jsonb_typeof(result) = 'object'),
  created_at timestamptz not null default now(),
  unique (user_id, submission_id),
  foreign key (level_id, level_version, game_id) references public.levels(id, version, game_id),
  check (correct = (score = 100))
);
create index attempts_user_recent on public.attempts(user_id, created_at desc);

create table public.progress (
  user_id uuid not null references public.profiles(id) on delete cascade,
  game_id text not null,
  level_id text not null,
  level_version integer not null,
  completed boolean not null default false,
  best_score integer not null check (best_score between 0 and 100),
  last_score integer not null check (last_score between 0 and 100),
  attempt_count integer not null check (attempt_count > 0),
  first_completed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, level_id, level_version),
  foreign key (level_id, level_version, game_id) references public.levels(id, version, game_id),
  check (completed = (first_completed_at is not null)),
  check (completed = (best_score = 100)),
  check (last_score <= best_score)
);

create function private.create_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id, display_name)
  values (new.id, coalesce(nullif(left(btrim(new.raw_user_meta_data ->> 'display_name'), 80), ''), 'Student'))
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function private.create_profile() from public;
create trigger on_auth_user_created after insert on auth.users
for each row execute function private.create_profile();

-- Create profiles for existing accounts.
insert into public.profiles(id, display_name)
select id, coalesce(nullif(left(btrim(raw_user_meta_data ->> 'display_name'), 80), ''), 'Student')
from auth.users on conflict (id) do nothing;

create function private.touch_profile() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end;
$$;
create trigger profiles_touch before update on public.profiles
for each row execute function private.touch_profile();

-- Reject stale grades when a definition changes during grading.
create function private.touch_level() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); new.revision := gen_random_uuid(); return new; end;
$$;
create trigger levels_touch before update on public.levels
for each row execute function private.touch_level();

create function private.touch_solution_level() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    update public.levels set updated_at = now() where id = old.level_id and version = old.level_version;
    return old;
  else
    update public.levels set updated_at = now() where id = new.level_id and version = new.level_version;
    return new;
  end if;
end;
$$;
create trigger solutions_touch after insert or update or delete on private.level_solutions
for each row execute function private.touch_solution_level();

create function private.touch_game_levels() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.grader_key is distinct from old.grader_key or new.status is distinct from old.status then
    update public.levels set updated_at = now() where game_id = new.id;
  end if;
  return new;
end;
$$;
create trigger games_touch_levels after update of grader_key, status on public.games
for each row execute function private.touch_game_levels();

alter table public.profiles enable row level security;
alter table public.games enable row level security;
alter table public.levels enable row level security;
alter table public.attempts enable row level security;
alter table public.progress enable row level security;
alter table private.level_solutions enable row level security;

revoke all on public.profiles, public.games, public.levels, public.attempts, public.progress from public, anon, authenticated;
revoke all on private.level_solutions from public, anon, authenticated;
grant select on public.games, public.levels to anon, authenticated;
grant select on public.profiles, public.attempts, public.progress to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant all on public.profiles, public.games, public.levels, public.attempts, public.progress to service_role;
grant all on private.level_solutions to service_role;

create policy games_catalog on public.games for select to anon, authenticated using (true);
create policy levels_published on public.levels for select to anon, authenticated
using (status = 'published' and exists (select 1 from public.games g where g.id = game_id and g.status = 'active'));
create policy profiles_own_read on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy profiles_own_name on public.profiles for update to authenticated
using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
create policy attempts_own_read on public.attempts for select to authenticated using ((select auth.uid()) = user_id);
create policy progress_own_read on public.progress for select to authenticated using ((select auth.uid()) = user_id);
-- Clients can read their results but cannot write grades or read solutions.

-- Service-role RPCs run with the caller's privileges.
create function public.get_grading_level(p_level_id text, p_version integer) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'id', l.id, 'version', l.version, 'game_id', l.game_id, 'title', l.title,
    'sort_order', l.sort_order, 'public_config', l.public_config, 'revision', l.revision,
    'grader_key', g.grader_key, 'solution', s.solution
  ) from public.levels l
  join public.games g on g.id = l.game_id
  join private.level_solutions s on s.level_id = l.id and s.level_version = l.version
  where l.id = p_level_id and l.version = p_version and l.status = 'published' and g.status = 'active';
$$;
revoke all on function public.get_grading_level(text, integer) from public, anon, authenticated;
grant execute on function public.get_grading_level(text, integer) to service_role;

create function public.record_attempt(
  p_user_id uuid, p_submission_id uuid, p_game_id text, p_level_id text,
  p_level_version integer, p_revision uuid, p_request_hash text,
  p_answer jsonb, p_result jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_attempt public.attempts;
  v_progress public.progress;
  v_revision uuid;
  v_score integer;
  v_correct boolean;
begin
  -- Serialize submissions per user, including simultaneous duplicate requests.
  perform 1 from public.profiles where id = p_user_id for update;
  if not found then raise exception using errcode = 'P0001', message = 'PROFILE_NOT_FOUND'; end if;

  select * into v_attempt from public.attempts where user_id = p_user_id and submission_id = p_submission_id;
  if found then
    if v_attempt.request_hash <> p_request_hash then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT';
    end if;
    select * into v_progress from public.progress where user_id = p_user_id
      and level_id = v_attempt.level_id and level_version = v_attempt.level_version;
    return jsonb_build_object('attempt', to_jsonb(v_attempt), 'progress', to_jsonb(v_progress), 'replayed', true);
  end if;

  if (select count(*) from public.attempts where user_id = p_user_id and created_at > now() - interval '60 seconds') >= 30 then
    raise exception using errcode = 'P0001', message = 'SUBMISSION_RATE_LIMIT';
  end if;

  -- Keep the definition unchanged until the attempt commits.
  select l.revision into v_revision from public.levels l
  join public.games g on g.id = l.game_id
  where l.id = p_level_id and l.version = p_level_version and l.game_id = p_game_id
    and l.status = 'published' and g.status = 'active' for share of l, g;
  if not found then raise exception using errcode = 'P0001', message = 'LEVEL_NOT_AVAILABLE'; end if;
  if v_revision <> p_revision then raise exception using errcode = 'P0001', message = 'LEVEL_CHANGED'; end if;

  v_score := (p_result ->> 'score')::integer;
  v_correct := (p_result ->> 'correct')::boolean;
  if v_score is null or v_correct is null or (v_score = 100) <> v_correct then
    raise exception using errcode = 'P0001', message = 'INVALID_GRADE';
  end if;

  insert into public.attempts(submission_id, user_id, game_id, level_id, level_version,
    level_revision, request_hash, answer, score, correct, result)
  values (p_submission_id, p_user_id, p_game_id, p_level_id, p_level_version,
    p_revision, p_request_hash, p_answer, v_score, v_correct, p_result)
  returning * into v_attempt;

  insert into public.progress(user_id, game_id, level_id, level_version, completed,
    best_score, last_score, attempt_count, first_completed_at)
  values (p_user_id, p_game_id, p_level_id, p_level_version, v_correct,
    v_score, v_score, 1, case when v_correct then now() else null end)
  on conflict (user_id, level_id, level_version) do update set
    completed = public.progress.completed or excluded.completed,
    best_score = greatest(public.progress.best_score, excluded.best_score),
    last_score = excluded.last_score,
    attempt_count = public.progress.attempt_count + 1,
    first_completed_at = coalesce(public.progress.first_completed_at, excluded.first_completed_at),
    updated_at = now()
  returning * into v_progress;
  return jsonb_build_object('attempt', to_jsonb(v_attempt), 'progress', to_jsonb(v_progress), 'replayed', false);
end;
$$;
revoke all on function public.record_attempt(uuid, uuid, text, text, integer, uuid, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.record_attempt(uuid, uuid, text, text, integer, uuid, text, jsonb, jsonb) to service_role;

revoke all on function private.touch_profile(), private.touch_level(), private.touch_solution_level(), private.touch_game_levels() from public;
commit;
