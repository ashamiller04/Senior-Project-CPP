// Home-page catalog. Teammates add their puzzle here; planned entries cannot be opened.
// IDs match the backend catalog in supabase/seed.sql.
export const PLATFORM_NAME = 'C++ Puzzles';

export const games = [
  { id: 'memory-map', route: 'memory-mapper', title: 'Memory Mapper', status: 'active', thumbnail: 'memory',
    description: 'Build the stack and heap line by line: function frames, pointers, references, arrays, and object lifetime.' },
  { id: 'game-2', title: 'Puzzle 2', status: 'planned', description: 'This puzzle will be added later.' },
  { id: 'game-3', title: 'Puzzle 3', status: 'planned', description: 'This puzzle will be added later.' }
];
