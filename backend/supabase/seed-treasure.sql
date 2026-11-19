-- Point the Way to Treasure (game 2), exercise 1. Must match the non-draft problems in content/treasure.json (tests/treasure-seed.test.ts).
-- Public configs carry the pointer and chest addresses only; the chosen chest stays in private.level_solutions.
begin;

insert into public.games(id, title, description, status, grader_key, sort_order) values
  ('treasure-map', 'Point the Way to Treasure', 'Read the address a pointer stores and find the chest at that address.', 'active', 'pick-target', 2)
on conflict (id) do update set title = excluded.title, description = excluded.description,
  status = excluded.status, grader_key = excluded.grader_key, sort_order = excluded.sort_order;

-- Replaces the former game-2 placeholder. It never had levels; keep it if any were added since.
delete from public.games where id = 'game-2' and not exists (select 1 from public.levels where game_id = 'game-2');

insert into public.levels(id, version, game_id, title, status, sort_order, public_config) values
  ('treasure-ex1-p1', 1, 'treasure-map', 'Exercise 1, problem 1', 'published', 1,
   $json${"kind":"pick-target","pointer":{"name":"map","address":"0x00500BA1"},"targets":[{"id":"chest1","name":"chest_1","address":"0x00500BA1"},{"id":"chest2","name":"chest_2","address":"0x001200FF"}]}$json$::jsonb),
  ('treasure-ex1-p2', 1, 'treasure-map', 'Exercise 1, problem 2', 'published', 2,
   $json${"kind":"pick-target","pointer":{"name":"map","address":"0x00005601"},"targets":[{"id":"chest1","name":"chest_1","address":"0x00770B00"},{"id":"chest2","name":"chest_2","address":"0x00005601"}]}$json$::jsonb),
  ('treasure-ex1-p3', 1, 'treasure-map', 'Exercise 1, problem 3', 'published', 3,
   $json${"kind":"pick-target","pointer":{"name":"map","address":"0x0F077BB4"},"targets":[{"id":"chest1","name":"chest_1","address":"0x000155D6"},{"id":"chest2","name":"chest_2","address":"0x0F077BB4"},{"id":"chest3","name":"chest_3","address":"0xFF00ABC4"}]}$json$::jsonb)
on conflict (id, version) do update set title = excluded.title, status = excluded.status,
  sort_order = excluded.sort_order, public_config = excluded.public_config;

insert into private.level_solutions(level_id, level_version, solution) values
  ('treasure-ex1-p1', 1, '{"choice":"chest1"}'::jsonb),
  ('treasure-ex1-p2', 1, '{"choice":"chest2"}'::jsonb),
  ('treasure-ex1-p3', 1, '{"choice":"chest2"}'::jsonb)
on conflict (level_id, level_version) do update set solution = excluded.solution;

commit;
