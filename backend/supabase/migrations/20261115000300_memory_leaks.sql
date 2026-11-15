begin;

-- Instructor levels for Memory Leak Fix-It. Its levels use the game's own grader (leak-fix),
-- so a saved level's grader_key is set only for Memory Mapper's guided-step lessons.
-- The level summary names its game so the editor can list each game's levels separately,
-- and a level without a lesson (leak levels) returns its public configuration as `lesson`.

create or replace function private.level_summary(p_level_id text) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'id', l.id, 'gameId', l.game_id, 'version', l.version, 'status', l.status, 'title', l.title,
    'objective', coalesce(l.public_config -> 'lesson' ->> 'objective', ''),
    'lesson', coalesce(l.public_config -> 'lesson', l.public_config), 'authoring', l.authoring,
    'publishedVersion', (select p.version from public.levels p where p.id = l.id and p.status = 'published'),
    'updatedAt', l.updated_at
  ) from public.levels l where l.id = p_level_id order by l.version desc limit 1;
$$;

create or replace function public.save_level_draft(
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
    case when p_game_id = 'memory-map' then 'guided-step' end, p_public_config, p_user_id, p_authoring)
  on conflict (id, version) do update set title = excluded.title, public_config = excluded.public_config, authoring = excluded.authoring;

  insert into private.level_solutions(level_id, level_version, solution) values (p_level_id, v_version, p_solution)
  on conflict (level_id, level_version) do update set solution = excluded.solution;
  return private.level_summary(p_level_id);
end;
$$;

revoke all on function private.level_summary(text) from public, anon, authenticated;
grant execute on function private.level_summary(text) to service_role;
revoke all on function public.save_level_draft(uuid, text, boolean, text, text, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_level_draft(uuid, text, boolean, text, text, jsonb, jsonb, jsonb) to service_role;

commit;
