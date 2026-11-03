begin;

-- Guided lessons grade one move per attempt: a correct move can score below 100.
-- Completion is therefore grader-driven: a level is complete when an attempt scores 100.
-- memory-map grades are unchanged because that grader's correct already equals (score = 100).

-- A level may name its own grader; null keeps the game's default grader.
alter table public.levels add column grader_key text check (grader_key ~ '^[a-z][a-z0-9-]{1,63}$');

-- Replace the unnamed check (correct = (score = 100)) with "a full score is always correct".
do $$
declare v_name text;
begin
  select c.conname into v_name from pg_constraint c
  where c.conrelid = 'public.attempts'::regclass and c.contype = 'c'
    and pg_get_constraintdef(c.oid) ~ 'correct = \(score = 100\)';
  if v_name is null then raise exception 'attempts correctness check not found'; end if;
  execute format('alter table public.attempts drop constraint %I', v_name);
end;
$$;
alter table public.attempts add constraint attempts_full_score_correct check (score < 100 or correct);

create or replace function public.get_grading_level(p_level_id text, p_version integer) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'id', l.id, 'version', l.version, 'game_id', l.game_id, 'title', l.title,
    'sort_order', l.sort_order, 'public_config', l.public_config, 'revision', l.revision,
    'grader_key', coalesce(l.grader_key, g.grader_key), 'solution', s.solution
  ) from public.levels l
  join public.games g on g.id = l.game_id
  join private.level_solutions s on s.level_id = l.id and s.level_version = l.version
  where l.id = p_level_id and l.version = p_version and l.status = 'published' and g.status = 'active';
$$;
revoke all on function public.get_grading_level(text, integer) from public, anon, authenticated;
grant execute on function public.get_grading_level(text, integer) to service_role;

create or replace function public.record_attempt(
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
  v_completed boolean;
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
  if v_score is null or v_correct is null or (v_score = 100 and not v_correct) then
    raise exception using errcode = 'P0001', message = 'INVALID_GRADE';
  end if;
  v_completed := v_score = 100;

  insert into public.attempts(submission_id, user_id, game_id, level_id, level_version,
    level_revision, request_hash, answer, score, correct, result)
  values (p_submission_id, p_user_id, p_game_id, p_level_id, p_level_version,
    p_revision, p_request_hash, p_answer, v_score, v_correct, p_result)
  returning * into v_attempt;

  -- Best score is the furthest result reached; weaker or wrong attempts only add to the count.
  insert into public.progress(user_id, game_id, level_id, level_version, completed,
    best_score, last_score, attempt_count, first_completed_at)
  values (p_user_id, p_game_id, p_level_id, p_level_version, v_completed,
    v_score, v_score, 1, case when v_completed then now() else null end)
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

commit;
