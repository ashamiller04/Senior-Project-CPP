// Home-page catalog. Teammates add their game here; planned entries cannot be opened.
// IDs match the backend catalog in supabase/seed.sql.
export const PLATFORM_NAME = 'C++ Games';

export const games = [
  { id: 'memory-map', route: 'memory-mapper', title: 'Memory Mapper', status: 'active', thumbnail: 'memory',
    description: 'Build the stack and heap line by line: function frames, pointers, references, arrays, and object lifetime.' },
  { id: 'game-2', title: 'Game 2', status: 'planned', description: 'Rules and format to be defined by the team.' },
  { id: 'game-3', title: 'Game 3', status: 'planned', description: 'Rules and format to be defined by the team.' }
];
