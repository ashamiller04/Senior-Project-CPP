begin;

insert into public.games(id, title, description, status, grader_key, sort_order) values
  ('memory-map', 'Memory Mapper', 'C++ stack, heap, and pointer puzzles.', 'active', 'memory-map', 1),
  ('game-2', 'Game 2', 'Rules and answer format to be defined by the team.', 'planned', null, 2),
  ('game-3', 'Game 3', 'Rules and answer format to be defined by the team.', 'planned', null, 3)
on conflict (id) do update set title = excluded.title, description = excluded.description,
  status = excluded.status, grader_key = excluded.grader_key, sort_order = excluded.sort_order;

-- Authored memory exercise; addresses and values are fixed.
insert into public.levels(id, version, game_id, title, status, sort_order, public_config) values (
  'memory-map-01', 1, 'memory-map', 'Stack, heap and pointers', 'published', 1,
  $json${
    "schemaVersion": 1,
    "instructions": "Map memory at line 6, before delete[] arr.",
    "source": "int main() {\n  int x = 5;\n  int* ptr = &x;\n  int* arr = new int[3]\n    {10, 20, 30};\n  // map memory here\n  delete[] arr;\n}",
    "checkpoint": {"id": "before-delete", "sourceLine": 6},
    "engine": {"name": "authored-fixture", "version": "1"},
    "model": {"addressKind": "illustrative", "intBytes": 4, "pointerBytes": 8},
    "slots": [
      {"id":"x","label":"x","cppType":"int","valueType":"int","region":"stack","address":"0x1000","byteSize":4,"lifetime":"live"},
      {"id":"ptr","label":"ptr","cppType":"int*","valueType":"address","region":"stack","address":"0x1008","byteSize":8,"lifetime":"live"},
      {"id":"arr","label":"arr","cppType":"int*","valueType":"address","region":"stack","address":"0x1010","byteSize":8,"lifetime":"live"},
      {"id":"arr0","label":"arr[0]","cppType":"int","valueType":"int","region":"heap","address":"0x2000","byteSize":4,"lifetime":"live"},
      {"id":"arr1","label":"arr[1]","cppType":"int","valueType":"int","region":"heap","address":"0x2004","byteSize":4,"lifetime":"live"},
      {"id":"arr2","label":"arr[2]","cppType":"int","valueType":"int","region":"heap","address":"0x2008","byteSize":4,"lifetime":"live"}
    ],
    "allocations": [{"id":"array-0","baseAddress":"0x2000","byteSize":12,"elementIds":["arr0","arr1","arr2"],"state":"live"}],
    "memoryWindows": [{"region":"heap","baseAddress":"0x1ffc","byteSize":20,"allocationIds":["array-0"],"surroundingContents":"unspecified"}],
    "valueTiles": [
      {"id":"value-1","value":"5"},{"id":"value-2","value":"0x1000"},
      {"id":"value-3","value":"0x2000"},{"id":"value-4","value":"10"},
      {"id":"value-5","value":"20"},{"id":"value-6","value":"30"}
    ]
  }$json$::jsonb
) on conflict (id, version) do update set public_config = excluded.public_config,
  title = excluded.title, status = excluded.status, sort_order = excluded.sort_order;

insert into private.level_solutions(level_id, level_version, solution) values (
  'memory-map-01', 1,
  '{"schemaVersion":1,"expected":[{"slotId":"x","value":"5"},{"slotId":"ptr","value":"0x1000"},{"slotId":"arr","value":"0x2000"},{"slotId":"arr0","value":"10"},{"slotId":"arr1","value":"20"},{"slotId":"arr2","value":"30"}]}'::jsonb
) on conflict (level_id, level_version) do update set solution = excluded.solution;

commit;
