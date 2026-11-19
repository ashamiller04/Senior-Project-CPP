// Point the Way to Treasure: the map is a pointer; find the chest at the address it stores.
// Artwork by the game's original author (see THIRD_PARTY.md); layout and feedback follow Memory Mapper.
import content from '../content/treasure.json';
import { createGameClient } from './game-api.js';
import { treasureAsset } from './treasure-assets.js';
import { completedFromServer, displayAddress, gradeChoice, nextProblemIndex, parseStoredProgress, TREASURE_GAME_ID, treasureProgressKey } from './treasure-logic.js';

const $ = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));
const HELP_SEEN_KEY = 'treasure-map.help-seen.v1';
// Problems marked "draft": true in content/treasure.json stay hidden until they are finished and seeded.
const problems = content.problems.filter(problem => !problem.draft);
const { scene } = content;
// Addresses and C++ names in feedback read as code, like the rest of the panel.
const codeText = text => escape(text).replace(/(?:&amp;)?\bchest_\d+\b|\b0x[0-9A-Fa-f]+\b/g, match => `<code>${match}</code>`);
const chestLabel = id => `Chest ${id.replace(/\D/g, '')}`;
const syncLabels = { offline: 'Offline', saving: 'Saving…', saved: 'Saved', failed: 'Not saved' };
const syncTitles = { offline: 'Progress is stored in this browser only.', saving: 'Recording your answer.', saved: 'Your answers are recorded.', failed: 'An answer could not be recorded. You can keep playing.' };
const slides = [
  'Hand-drawn slide: In this game, pointers are represented by treasure maps. A gator’s hand points to a map with a dotted path to an X. Each map leads to exactly one treasure location, like how pointers point to exactly one memory address.',
  'Hand-drawn slide: Treasure maps can be empty, representing unassigned pointers. They can also point to a non-existent location, representing null pointers.',
  'Hand-drawn slide: Treasure can also have an alias, a second name. “The Treasure of the Swamp” and “The Gator’s Treasure” both refer to the same treasure chest.'
];

function readStorage(key) { try { return localStorage.getItem(key); } catch { return null; } }
function writeStorage(key, value) { try { localStorage.setItem(key, value); } catch { /* Storage is optional. */ } }

/** `onProgress` runs when server progress adds completed problems, so the home page can update. */
export function createTreasureGame({ memoryPrefix, clientOptions = {}, onProgress = () => {} }) {
  const client = createGameClient({ ...clientOptions, gameId: TREASURE_GAME_ID, onStatus: showStatus });
  let index = 0, selected = null, result = null, done = new Set(), storageKey = treasureProgressKey('', memoryPrefix), slide = 0, focusAfterRender = null, entered = false;
  const problem = () => problems[index];
  const solved = () => result?.correct === true;

  function showStatus(status) {
    const element = $('treasure-sync');
    element.textContent = syncLabels[status]; element.dataset.state = status; element.title = syncTitles[status];
  }
  function save() { writeStorage(storageKey, JSON.stringify([...done])); }
  // `owner` is the storage key when the request started; a reply for an earlier account is ignored.
  function markDone(ids, owner) {
    if (owner !== storageKey) return;
    const before = done.size;
    for (const id of ids) done.add(id);
    if (done.size !== before) { save(); if (entered) render(); onProgress(); }
  }
  function loadServerProgress() {
    const owner = storageKey;
    client.loadProgress().then(progress => markDone(completedFromServer(progress, problems, content.version), owner));
  }

  function renderRail() {
    $('treasure-path').innerHTML = problems.map((item, position) => {
      const active = position === index, complete = done.has(item.id);
      return `<button class="path-item${active ? ' active' : ''}${complete ? ' done' : ''}" data-problem="${position}" aria-label="Exercise ${position + 1}${complete ? ', completed' : ''}"${active ? ' aria-current="step"' : ''}><span class="path-number">${complete ? '✓' : position + 1}</span><span class="path-name">Exercise ${position + 1}<small>${item.chests.length} chests${complete ? ' · completed' : ''}</small></span></button>`;
    }).join('');
  }

  // Chests are built once per problem so focus stays on the button that was pressed.
  function buildScene() {
    const current = problem();
    $('treasure-map-image').src = treasureAsset(current.map.image);
    $('treasure-map-image').alt = `Treasure map held by a gator. It reads: ${current.map.name} = treasure_chest; treasure_chest = ${displayAddress(current.map.address)}`;
    $('treasure-chests').innerHTML = current.chests.map(chest => {
      const spot = scene.spots[chest.id];
      // Labels for chests on the right half extend leftward so they stay inside the picture.
      const side = spot.x + scene.chestWidth / 2 > 60 ? 'end' : 'start';
      return `<div class="treasure-spot" style="left:${spot.x}%;top:${spot.y}%;width:${scene.chestWidth}%" data-side="${side}"><button type="button" class="treasure-chest" data-chest="${chest.id}" aria-label="${chestLabel(chest.id)}" aria-pressed="false"><img src="${treasureAsset('chest.webp')}" alt="" draggable="false"></button><span class="treasure-address" hidden><code>&amp;${escape(chest.name)}</code><code>${escape(displayAddress(chest.address))}</code></span></div>`;
    }).join('');
  }

  function render() {
    const current = problem(), total = problems.length;
    renderRail();
    $('treasure-title').textContent = `Exercise ${index + 1}`;
    $('treasure-progress-label').textContent = `${done.size} of ${total} complete`;
    $('treasure-progress-bar').max = total; $('treasure-progress-bar').value = done.size;
    $('treasure-prompt').innerHTML = `<code>${escape(current.map.name)}</code> is a pointer. It stores the address <code>${escape(displayAddress(current.map.address))}</code>. Find the chest at that address.`;
    const chest = current.chests.find(item => item.id === selected);
    $('treasure-selection').hidden = solved();
    $('treasure-selection').innerHTML = chest
      ? `<strong>${chestLabel(chest.id)}</strong><span><code>&amp;${escape(chest.name)}</code> is <code>${escape(displayAddress(chest.address))}</code></span>`
      : '<span class="muted">Select a chest to see its address.</span>';
    for (const button of document.querySelectorAll('#treasure-chests [data-chest]')) {
      const id = button.dataset.chest, isSelected = id === selected, opened = solved() && result.chest.id === id;
      button.setAttribute('aria-pressed', String(isSelected));
      button.classList.toggle('selected', isSelected);
      button.classList.toggle('opened', opened);
      button.disabled = solved();
      button.setAttribute('aria-label', `${chestLabel(id)}${opened ? ', opened' : ''}`);
      button.querySelector('img').src = treasureAsset(opened ? 'chest-correct.webp' : isSelected ? 'chest-selected.webp' : 'chest.webp');
      button.nextElementSibling.hidden = !(isSelected || opened);
    }
    $('treasure-feedback').innerHTML = result && !result.correct ? codeText(result.message) : '';
    $('treasure-feedback').className = `feedback${result && !result.correct ? ' error' : ''}`;
    $('treasure-solved').hidden = !solved();
    if (solved()) $('treasure-solved').innerHTML = `<strong>Correct</strong><p>${codeText(result.message)}</p>`;
    const next = nextProblemIndex(problems, done, index);
    $('treasure-open').disabled = !solved() && !selected;
    $('treasure-open').textContent = !solved() ? 'Open chest' : next === -1 ? 'Back to all puzzles' : 'Next exercise';
    if (focusAfterRender) { focusAfterRender.focus({ preventScroll: true }); focusAfterRender = null; }
  }

  function load(position) {
    index = position; selected = null; result = null;
    buildScene(); render();
  }

  function select(id) {
    if (solved()) return;
    selected = id; result = null; render();
  }

  function open() {
    if (solved()) {
      const next = nextProblemIndex(problems, done, index);
      if (next === -1) { location.hash = '#/home'; return; }
      load(next);
      $('treasure-title').focus({ preventScroll: true });
      return;
    }
    if (!selected) return;
    const current = problem(), choice = selected, owner = storageKey;
    result = gradeChoice(current, choice);
    selected = null;
    if (result.correct) { done.add(current.id); save(); focusAfterRender = $('treasure-open'); }
    else { focusAfterRender = document.querySelector(`#treasure-chests [data-chest="${choice}"]`); }
    render();
    // Local feedback is immediate; the server records the attempt and its own grade.
    client.submit({ levelId: current.levelId, levelVersion: content.version, answer: { choice } }).then(response => {
      if (response?.progress?.completed) markDone([current.id], owner);
    });
  }

  function showSlide(position) {
    slide = (position + slides.length) % slides.length;
    $('treasure-slide').src = treasureAsset(`how-to-play-${slide + 1}.png`);
    $('treasure-slide').alt = slides[slide];
    $('treasure-slide-count').textContent = `${slide + 1} of ${slides.length}`;
  }
  function openHelp() { showSlide(0); $('treasure-help-dialog').showModal(); }

  $('treasure-chests').addEventListener('click', event => {
    const button = event.target.closest('[data-chest]');
    if (button && !button.disabled) select(button.dataset.chest);
  });
  $('treasure-path').addEventListener('click', event => {
    const button = event.target.closest('[data-problem]');
    if (button) load(Number(button.dataset.problem));
  });
  $('treasure-open').addEventListener('click', open);
  $('treasure-help').addEventListener('click', openHelp);
  $('treasure-slide-prev').addEventListener('click', () => showSlide(slide - 1));
  $('treasure-slide-next').addEventListener('click', () => showSlide(slide + 1));
  for (const button of $('treasure-help-dialog').querySelectorAll('[data-close]')) button.addEventListener('click', () => $('treasure-help-dialog').close());
  $('treasure-help-dialog').addEventListener('close', () => writeStorage(HELP_SEEN_KEY, '1'));
  $('treasure-islands').src = treasureAsset(scene.image);
  Object.assign($('treasure-map-image').style, { left: `${scene.map.x}%`, top: `${scene.map.y}%`, width: `${scene.map.width}%` });

  return {
    enter() {
      entered = true;
      const first = nextProblemIndex(problems, done, problems.length - 1);
      load(first === -1 ? 0 : first);
      if (!readStorage(HELP_SEEN_KEY)) openHelp();
      loadServerProgress();
    },
    // Runs after the shell sets the new token, so a signed-in account's server progress reaches the home page.
    sessionChanged(memoryKey) {
      storageKey = treasureProgressKey(memoryKey, memoryPrefix);
      done = parseStoredProgress(readStorage(storageKey), problems);
      entered = false;
      loadServerProgress();
    },
    progress: () => ({ done: done.size, total: problems.length }),
    setToken: token => client.setToken(token)
  };
}
