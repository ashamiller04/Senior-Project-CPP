begin;

-- Student leaderboard. A level counts once per student (any version) while the level has a
-- published version and its game is active, so published levels count and retired ones drop out.
-- Ties on (total, time the total was reached) share a rank. User ids are never returned.
create function public.get_leaderboard(p_user_id uuid, p_limit integer default 50) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with counted as (
    select pr.user_id, pr.game_id, count(distinct pr.level_id)::integer as n, max(pr.first_completed_at) as reached
    from public.progress pr
    join public.games g on g.id = pr.game_id and g.status = 'active'
    join public.profiles p on p.id = pr.user_id and p.role = 'student'
    where pr.completed
      and exists (select 1 from public.levels l where l.id = pr.level_id and l.status = 'published')
    group by pr.user_id, pr.game_id
  ),
  totals as (
    select c.user_id, sum(c.n)::integer as total, max(c.reached) as reached,
      jsonb_object_agg(c.game_id, c.n) as by_game
    from counted c group by c.user_id
  ),
  ranked as (
    select t.user_id, p.display_name, t.total, t.by_game,
      rank() over (order by t.total desc, t.reached asc)::integer as rnk,
      row_number() over (order by t.total desc, t.reached asc, p.display_name asc, t.user_id) as pos
    from totals t join public.profiles p on p.id = t.user_id
  ),
  shaped as (
    select r.pos, r.user_id, jsonb_build_object(
      'rank', r.rnk, 'name', r.display_name, 'total', r.total, 'byGame', r.by_game,
      'isYou', r.user_id = p_user_id) as entry
    from ranked r
  )
  select jsonb_build_object(
    'games', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'title', g.title) order by g.sort_order, g.id)
      from public.games g where g.status = 'active'), '[]'::jsonb),
    'entries', coalesce((select jsonb_agg(s.entry order by s.pos) from shaped s
      where s.pos <= greatest(1, least(coalesce(p_limit, 50), 100))), '[]'::jsonb),
    'you', (select s.entry from shaped s where s.user_id = p_user_id)
  );
$$;

revoke all on function public.get_leaderboard(uuid, integer) from public, anon, authenticated;
grant execute on function public.get_leaderboard(uuid, integer) to service_role;

commit;
