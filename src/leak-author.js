// Level editor tab for Memory Leak Fix-It: a starter program that leaks and a solution that
// frees everything. "Check level" runs both in the engine; the server runs the same check on save.
import { highlightLines } from './cpp-highlight.js';
import { createLeakRunner } from './leak-worker.js';
import { leakLevelFields, MEMORY_LEAKS, MEMORY_MAP } from './level-store.js';

const $ = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));
const STATUS_NAMES = { draft: 'Draft', published: 'Live', retired: 'Unpublished' };
const STARTER = 'int main() {\n  int* count = new int(3);\n  int result = *count + 1;\n  return result;\n}';
const SOLUTION = 'int main() {\n  int* count = new int(3);\n  int result = *count + 1;\n  delete count;\n  return result;\n}';
// Must match the editor's CSS: the line marker is positioned from these.
const EDITOR_PADDING = 14, EDITOR_LINE = 22;
const EDITORS = ['starter', 'solution'];

/** Problems that stop a leak level from being saved, besides the engine check. */
export function leakLevelProblems({ title, prompt }) {
  const problems = [];
  if (!title.trim()) problems.push('Give the level a title.');
  if (!prompt.trim()) problems.push('Write a prompt that tells students what to fix.');
  return problems;
}

/** The rail's game switch shows either Memory Mapper's editor (author.js) or this one. */
export function startLeakAuthor({ store, onPlay, onPublished = () => {} }) {
  const runner = createLeakRunner();
  let game = MEMORY_MAP, levels = [], current = blank(), result = null, busy = false, dirty = true;
  let notice = { kind: '', text: '' }, noticeTimer = null;
  const gutters = { starter: 0, solution: 0 };

  function blank() { return { id: null, title: '', prompt: '', code: STARTER, solution: SOLUTION, status: null }; }

  function showGame(next) {
    game = next;
    const leaks = game === MEMORY_LEAKS;
    for (const button of document.querySelectorAll('[data-author-game]')) {
      const active = button.dataset.authorGame === game;
      button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active));
    }
    $('author-main').hidden = leaks; $('author-new').hidden = leaks; $('author-levels-group').hidden = leaks;
    $('leak-author-main').hidden = !leaks; $('leak-new').hidden = !leaks; $('leak-levels-group').hidden = !leaks;
    if (leaks) { refreshLevels(); render(); }
  }

  async function refreshLevels() {
    try { levels = await store.list(); } catch (error) { notice = { kind: 'error', text: error.message }; renderNotice(); }
    renderLevels();
  }
  function renderLevels() {
    $('leak-levels').innerHTML = levels.length ? levels.map(level => `<li><button class="author-level${level.id === current.id ? ' active' : ''}" data-open-leak="${escape(level.id)}"><span>${escape(level.title)}</span><small class="status-${escape(level.status)}">${STATUS_NAMES[level.status] ?? escape(level.status)}${level.status === 'draft' && level.publishedVersion ? ', older version live' : ''}</small></button></li>`).join('') : '<li class="author-empty">No levels yet</li>';
  }

  function paintEditor(name) {
    const input = $(`leak-${name}`), lines = input.value.split('\n').length;
    $(`leak-${name}-highlight`).innerHTML = `${highlightLines(input.value).join('\n')}\n`;
    if (lines !== gutters[name]) {
      gutters[name] = lines;
      $(`leak-${name}-gutter`).innerHTML = Array.from({ length: lines }, (_, line) => `<span>${line + 1}</span>`).join('');
    }
    syncScroll(name);
  }
  function syncScroll(name) {
    const input = $(`leak-${name}`);
    $(`leak-${name}-highlight`).scrollTop = input.scrollTop; $(`leak-${name}-highlight`).scrollLeft = input.scrollLeft;
    $(`leak-${name}-gutter`).style.transform = `translateY(${-input.scrollTop}px)`;
    // The starter marks its first leak; the solution marks where it fails.
    const checked = !dirty && result ? (name === 'starter' ? result.starter : result.solution) : null;
    const line = checked && !checked.passed ? checked.line ?? checked.leaks?.[0]?.line ?? null : null;
    const mark = $(`leak-${name}-mark`);
    mark.hidden = !line;
    if (line) { mark.style.transform = `translateY(${EDITOR_PADDING + (line - 1) * EDITOR_LINE - input.scrollTop}px)`; mark.classList.add('error'); }
  }

  function checkRow(label, check) {
    if (!check) return '';
    const leaks = check.leaks?.length ? `<ul class="leak-list">${check.leaks.map(leak => `<li><code>${escape(leak.type)}</code>${leak.line ? ` created on line ${leak.line}` : ''} · ${leak.size} B</li>`).join('')}</ul>` : '';
    const starter = label === 'Starter program', ok = starter ? check.status === 'leaked' : check.passed;
    // A leaking starter is listed allocation by allocation; anything else reads as the student would see it.
    const text = starter && ok ? `Leaks ${check.leaks.length} allocation${check.leaks.length === 1 ? '' : 's'} when main returns:` : check.message;
    return `<div class="leak-check-row ${ok ? 'ok' : 'problem'}"><h3>${label}</h3><p>${escape(text)}</p>${starter && ok ? leaks : ''}</div>`;
  }
  function renderResult() {
    const body = $('leak-result-body');
    $('leak-result').classList.toggle('stale', dirty && !!result);
    if (busy) { body.innerHTML = '<p class="author-placeholder">Running both programs…</p>'; return; }
    if (!result) { body.innerHTML = '<p class="author-placeholder">Not checked yet</p>'; return; }
    if (result.error) { body.innerHTML = `<div class="author-message error" role="alert"><strong>The check could not finish</strong><ul><li>${escape(result.error)}</li></ul></div>`; return; }
    body.innerHTML = `${result.ok ? '<div class="author-correct"><span class="author-tag">Ready</span><span>The starter leaks and the solution passes.</span></div>'
      : `<div class="author-message error" role="alert"><strong>This level can’t be saved yet</strong><ul>${result.problems.map(problem => `<li>${escape(problem)}</li>`).join('')}</ul></div>`}
      ${checkRow('Starter program', result.starter)}${checkRow('Solution', result.solution)}`;
  }
  function renderNotice() {
    $('leak-notice').textContent = notice.text; $('leak-notice').className = `author-notice ${notice.kind}`;
    $('leak-notice').hidden = !notice.text;
    clearTimeout(noticeTimer);
    if (notice.kind === 'success') noticeTimer = setTimeout(() => { notice = { kind: '', text: '' }; renderNotice(); }, 5000);
  }
  function renderControls() {
    const ready = !!result?.ok && !dirty && !busy;
    const check = $('leak-check');
    check.disabled = busy; check.textContent = busy ? 'Checking…' : 'Check level';
    // One primary action at a time: check until the result is current, then publish.
    check.className = ready ? 'secondary' : 'primary';
    $('leak-play').disabled = !ready; $('leak-save').disabled = !ready; $('leak-publish').disabled = !ready;
    $('leak-retire').hidden = !levels.some(level => level.id === current.id && (level.status === 'published' || level.publishedVersion));
    $('leak-status').hidden = !current.status;
    $('leak-status').textContent = STATUS_NAMES[current.status] ?? '';
    $('leak-status').className = `author-status status-${current.status ?? 'none'}`;
  }
  function render() {
    $('leak-title').value = current.title; $('leak-prompt').value = current.prompt;
    for (const name of EDITORS) {
      const value = name === 'starter' ? current.code : current.solution;
      if ($(`leak-${name}`).value !== value && document.activeElement !== $(`leak-${name}`)) $(`leak-${name}`).value = value;
      paintEditor(name);
    }
    renderLevels(); renderResult(); renderControls(); renderNotice();
  }

  function readFields() {
    current.title = $('leak-title').value; current.prompt = $('leak-prompt').value;
    current.code = $('leak-starter').value; current.solution = $('leak-solution').value;
  }
  async function check() {
    if (busy) return;
    readFields(); busy = true; notice = { kind: '', text: '' }; render();
    try { result = await runner.run('leak-level', current.code, current.solution); }
    catch (error) { result = { ok: false, error: error.message, problems: [error.message] }; }
    busy = false; dirty = false; render();
    $('leak-result').focus({ preventScroll: true });
  }
  function blocked() {
    readFields();
    const problems = leakLevelProblems(current);
    if (!problems.length) return false;
    notice = { kind: 'error', text: problems.join(' ') }; render();
    (current.title.trim() ? $('leak-prompt') : $('leak-title')).focus();
    return true;
  }
  async function save({ quiet = false } = {}) {
    if (blocked()) return false;
    try {
      const level = await store.save({ id: current.id, title: current.title.trim(), prompt: current.prompt.trim(), code: current.code, solution: current.solution });
      Object.assign(current, { id: level.id, status: level.status });
      if (!quiet) notice = { kind: 'success', text: 'Saved as a draft. Students can’t see it until you publish.' };
      await refreshLevels(); render(); return true;
    } catch (error) { notice = { kind: 'error', text: error.message }; render(); return false; }
  }
  function open(level) {
    const fields = leakLevelFields(level);
    current = { id: level.id, title: level.title, prompt: fields.prompt, code: fields.code, solution: fields.solution, status: level.status };
    $('leak-starter').value = current.code; $('leak-solution').value = current.solution;
    result = null; dirty = true; notice = { kind: '', text: '' };
    render(); check();
  }
  const changed = () => { dirty = true; readFields(); renderResult(); renderControls(); for (const name of EDITORS) syncScroll(name); };

  for (const name of EDITORS) {
    const input = $(`leak-${name}`);
    input.addEventListener('input', () => { paintEditor(name); changed(); });
    input.addEventListener('scroll', () => syncScroll(name));
    input.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); check(); } });
  }
  for (const id of ['leak-title', 'leak-prompt']) $(id).addEventListener('input', readFields);
  $('leak-check').addEventListener('click', check);
  $('leak-new').addEventListener('click', () => { current = blank(); result = null; dirty = true; notice = { kind: '', text: '' }; $('leak-starter').value = current.code; $('leak-solution').value = current.solution; render(); $('leak-title').focus(); });
  $('leak-save').addEventListener('click', () => save());
  $('leak-play').addEventListener('click', () => {
    if (blocked()) return;
    onPlay({ title: current.title.trim(), prompt: current.prompt.trim(), code: current.code, solution: current.solution });
  });
  $('leak-publish').addEventListener('click', async () => {
    if (!await save({ quiet: true })) return;
    try {
      await store.publish(current.id); current.status = 'published';
      notice = { kind: 'success', text: `“${current.title.trim()}” is live. Students will see it in Memory Leak Fix-It.` };
      await refreshLevels(); onPublished(); render();
    } catch (error) { notice = { kind: 'error', text: error.message }; render(); }
  });
  $('leak-retire').addEventListener('click', async () => {
    try {
      await store.retire(current.id); current.status = 'retired';
      notice = { kind: 'success', text: 'Unpublished. Students no longer see this level; their past attempts are kept.' };
      await refreshLevels(); onPublished(); render();
    } catch (error) { notice = { kind: 'error', text: error.message }; render(); }
  });
  $('leak-levels').addEventListener('click', event => {
    const button = event.target.closest('[data-open-leak]');
    const level = button && levels.find(item => item.id === button.dataset.openLeak);
    if (level) open(level);
  });
  $('author-games').addEventListener('click', event => {
    const button = event.target.closest('[data-author-game]');
    if (button && button.dataset.authorGame !== game) showGame(button.dataset.authorGame);
  });
  $('leak-starter').value = current.code; $('leak-solution').value = current.solution;

  return {
    enter() { showGame(game); },
    showGame
  };
}
