begin;

-- Instructors create levels. Role and authorship are enforced here as well as in the API.
-- Clients can only update profiles.display_name, so nobody can grant themselves a role.
alter table public.profiles add column role text not null default 'student' check (role in ('student', 'instructor', 'admin'));

alter table public.levels add column created_by uuid references public.profiles(id) on delete set null;
-- The editor's own state (hidden steps, edits). Students never need it.
alter table public.levels add column authoring jsonb check (authoring is null or (jsonb_typeof(authoring) = 'object' and pg_column_size(authoring) <= 131072));
create index levels_author on public.levels(created_by, id, version desc);

-- Authorship is not public: the catalog exposes level content, not who wrote it or their working state.
revoke select on public.levels from anon, authenticated;
grant select (id, version, game_id, title, status, sort_order, public_config, grader_key, revision, created_at, updated_at) on public.levels to anon, authenticated;

create function private.require_instructor(p_user_id uuid) returns void
language plpgsql stable security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = p_user_id and role in ('instructor', 'admin')) then
    raise exception using errcode = 'P0001', message = 'NOT_INSTRUCTOR';
  end if;
end;
$$;

-- One row per level: its newest version, and which version students currently play.
create function private.level_summary(p_level_id text) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'id', l.id, 'version', l.version, 'status', l.status, 'title', l.title,
    'objective', coalesce(l.public_config -> 'lesson' ->> 'objective', ''),
    'lesson', l.public_config -> 'lesson', 'authoring', l.authoring,
    'publishedVersion', (select p.version from public.levels p where p.id = l.id and p.status = 'published'),
    'updatedAt', l.updated_at
  ) from public.levels l where l.id = p_level_id order by l.version desc limit 1;
$$;

create function public.list_instructor_levels(p_user_id uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
begin
  perform private.require_instructor(p_user_id);
  return coalesce((
    select jsonb_agg(private.level_summary(ids.id) order by ids.created)
    from (select l.id, min(l.created_at) as created from public.levels l where l.created_by = p_user_id group by l.id) ids
  ), '[]'::jsonb);
end;
$$;

-- Creates a level, updates its draft, or starts a new draft version beside the published one.
-- Published versions are never rewritten: attempts and progress refer to them.
create function public.save_level_draft(
  p_user_id uuid, p_level_id text, p_create boolean, p_game_id text, p_title text,
  p_public_config jsonb, p_solution jsonb, p_authoring jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_latest public.levels;
  v_version integer;
begin
  perform private.require_instructor(p_user_id);
  -- Serializes this instructor's saves so the level limit and version numbers cannot race.
  perform 1 from public.profiles where id = p_user_id for update;
  select * into v_latest from public.levels where id = p_level_id order by version desc limit 1 for update;

  if p_create then
    if found then raise exception using errcode = 'P0001', message = 'LEVEL_ID_TAKEN'; end if;
    if (select count(distinct id) from public.levels where created_by = p_user_id) >= 200 then
      raise exception using errcode = 'P0001', message = 'LEVEL_LIMIT';
    end if;
    v_version := 1;
  else
    -- Someone else's level and a missing level answer the same way.
    if not found or v_latest.created_by is distinct from p_user_id then
      raise exception using errcode = 'P0001', message = 'LEVEL_NOT_OWNED';
    end if;
    if v_latest.game_id <> p_game_id then raise exception using errcode = 'P0001', message = 'LEVEL_NOT_OWNED'; end if;
    v_version := case when v_latest.status = 'draft' then v_latest.version else v_latest.version + 1 end;
  end if;

  insert into public.levels(id, version, game_id, title, status, sort_order, grader_key, public_config, created_by, authoring)
  values (p_level_id, v_version, p_game_id, p_title, 'draft',
    coalesce(v_latest.sort_order, 1000 + (select count(distinct id)::integer from public.levels where created_by = p_user_id)),
    'guided-step', p_public_config, p_user_id, p_authoring)
  on conflict (id, version) do update set title = excluded.title, public_config = excluded.public_config, authoring = excluded.authoring;

  insert into private.level_solutions(level_id, level_version, solution) values (p_level_id, v_version, p_solution)
  on conflict (level_id, level_version) do update set solution = excluded.solution;
  return private.level_summary(p_level_id);
end;
$$;

create function public.publish_level(p_user_id uuid, p_level_id text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v_latest public.levels;
begin
  perform private.require_instructor(p_user_id);
  select * into v_latest from public.levels where id = p_level_id order by version desc limit 1 for update;
  if not found or v_latest.created_by is distinct from p_user_id then
    raise exception using errcode = 'P0001', message = 'LEVEL_NOT_OWNED';
  end if;
  -- Only one version can be published, so the old one is retired first.
  update public.levels set status = 'retired' where id = p_level_id and status = 'published' and version <> v_latest.version;
  update public.levels set status = 'published' where id = p_level_id and version = v_latest.version and status <> 'published';
  return private.level_summary(p_level_id);
end;
$$;

create function public.retire_level(p_user_id uuid, p_level_id text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v_owner uuid;
begin
  perform private.require_instructor(p_user_id);
  select created_by into v_owner from public.levels where id = p_level_id order by version desc limit 1 for update;
  if not found or v_owner is distinct from p_user_id then
    raise exception using errcode = 'P0001', message = 'LEVEL_NOT_OWNED';
  end if;
  update public.levels set status = 'retired' where id = p_level_id and status = 'published';
  return private.level_summary(p_level_id);
end;
$$;

revoke all on function private.require_instructor(uuid), private.level_summary(text) from public, anon, authenticated;
grant execute on function private.require_instructor(uuid), private.level_summary(text) to service_role;
revoke all on function public.list_instructor_levels(uuid), public.save_level_draft(uuid, text, boolean, text, text, jsonb, jsonb, jsonb),
  public.publish_level(uuid, text), public.retire_level(uuid, text) from public, anon, authenticated;
grant execute on function public.list_instructor_levels(uuid), public.save_level_draft(uuid, text, boolean, text, text, jsonb, jsonb, jsonb),
  public.publish_level(uuid, text), public.retire_level(uuid, text) to service_role;

commit;
