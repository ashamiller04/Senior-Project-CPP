// Home-page catalog and routing. IDs match the backend catalog (backend/supabase/seed*.sql).
// An active game names its route, the element IDs of its view and main heading, the document
// title, and what its progress counts; app.js supplies its handlers under the same ID.
// Planned entries cannot be opened.
export const PLATFORM_NAME = 'C++ Puzzles';

export const games = [
  { id: 'memory-map', route: 'memory-mapper', view: 'game-view', heading: 'title', skipTo: 'workspace', unit: 'exercises',
    documentTitle: 'Memory Mapper · C++ stack and heap', title: 'Memory Mapper', shortTitle: 'Memory Mapper', status: 'active', thumbnail: 'memory',
    description: 'Build the stack and heap line by line: function frames, pointers, references, arrays, and object lifetime.' },
  { id: 'treasure-map', route: 'treasure-map', view: 'treasure-view', heading: 'treasure-title', skipTo: 'treasure-workspace', unit: 'exercises',
    documentTitle: 'Point the Way to Treasure · C++ pointers', title: 'Point the Way to Treasure', shortTitle: 'Treasure', status: 'active', thumbnail: 'treasure',
    description: 'Read the address a pointer stores, then find the treasure chest at that address.' },
  { id: 'memory-leaks', route: 'memory-leaks', view: 'leaks-view', heading: 'leaks-title', skipTo: 'leaks-workspace', unit: 'exercises',
    documentTitle: 'Memory Leak Fix-It · C++ dynamic memory', title: 'Memory Leak Fix-It', shortTitle: 'Leak Fix-It', status: 'active', thumbnail: 'leaks',
    description: 'Edit C++ programs so every new has a matching delete, then run them to check that nothing leaks.' }
];

export const activeGames = games.filter(game => game.status === 'active');
export const gameForRoute = route => activeGames.find(game => game.route === route) ?? null;
