// Instructor screen: paste a program, get a level, adjust it, publish it.
import workerURL, { workerType } from './worker-url.js';
import { highlightLines } from './cpp-highlight.js';
import { publishableLesson } from './level-store.js';

const $ = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));
const STARTER = 'int main() {\n  int x = 5;\n  int* p = new int(x);\n  *p = 7;\n  delete p;\n  p = nullptr;\n  return 0;\n}';
const DEFAULT_FILE = 'main.cpp';
const STATUS_NAMES = { draft: 'Draft', published: 'Live', retired: 'Unpublished' };
// Must match the editor's CSS: the line marker is positioned from these.
const EDITOR_PADDING = 14, EDITOR_LINE = 22;
const CHEVRON = '<svg class="author-chevron" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** A destination ID in the words a student sees on screen. */
export function destinationName(target, kind) {
  if (target === 'stack') return 'New function';
  if (target === 'heap') return 'New heap object';
  const [type, first, ...rest] = target.split(':');
  if (type === 'frame') return kind === 'return' || kind === 'scope' ? `${first}() frame` : `New variable in ${first}()`;
  if (type === 'heap') return `Heap object ${Number(first) + 1}${rest.length ? `, part ${rest.map(part => Number(part)).join('.')}` : ''}`;
  if (type === 'object') return `${rest[0]}${rest.length > 1 ? `, part ${rest.slice(1).join('.')}` : ''} in ${first}()`;
  if (type === 'static') return `Global ${first}`;
  return target;
}

/** The file name students see above the code. It is only a label; the engine always compiles its own file. */
export const cleanFileName = value => String(value ?? '').trim() || DEFAULT_FILE;

const regionOf = target => target.startsWith('heap') ? 'heap' : target.startsWith('static') ? 'static' : 'stack';

/** Applies instructor edits onto a freshly generated lesson. Returns how many no longer match a step. */
export function applyEdits(lesson, edits) {
  const used = new Set();
  for (const step of lesson.steps) {
    const edit = edits[step.key];
    if (!edit) continue;
    used.add(step.key);
    if (edit.hint !== undefined) step.hint = edit.hint;
    if (edit.explanation !== undefined) step.explanation = edit.explanation;
    if (edit.wrong) {
      step.choices = [step.choices[0], ...edit.wrong.map(item => item.label)];
      step.errors = Object.fromEntries(edit.wrong.map((item, index) => [index + 1, item.message]));
    }
  }
  return Object.keys(edits).filter(key => !used.has(key)).length;
}

/** Problems that would stop a level from being saved, in words an instructor can act on. */
export function levelProblems({ title, lesson }) {
  const problems = [];
  if (!title.trim()) problems.push('Give the level a title.');
  for (const [index, step] of (lesson?.steps || []).entries()) {
    const where = `Step ${index + 1} (line ${step.line})`;
    const wrong = step.choices.slice(1);
    if (!wrong.length) problems.push(`${where} needs at least one wrong card.`);
    if (step.choices.some(label => !label.trim())) problems.push(`${where} has a card with no text.`);
    if (new Set(step.choices).size !== step.choices.length) problems.push(`${where} has two cards with the same text.`);
    if (wrong.some((_, position) => !String(step.errors[position + 1] ?? '').trim())) problems.push(`${where} has a wrong card with no feedback message.`);
    if (!step.hint.trim() || !step.explanation.trim()) problems.push(`${where} needs a hint and an explanation.`);
  }
  return problems;
}

export function startAuthor({ store, onPlay, onExit, onPublished = () => {} }) {
  let worker = null, sequence = 0, levels = [], result = null, expanded = null, busy = false, rebuildAfter = false;
  let current = blank(), built = false, dirty = false, reveal = false, hoverLine = null, gutterLines = 0;
  let notice = { kind: '', text: '' }, noticeTimer = null;

  function blank() { return { id: null, title: '', objective: '', fileName: DEFAULT_FILE, source: STARTER, hidden: {}, edits: {}, status: null, version: 0 }; }

  function generate() {
    worker?.terminate();
    worker = new Worker(workerURL, { type: workerType });
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { worker.terminate(); reject(new Error('Building this level took too long. Check for a very long loop.')); }, 8000);
      worker.onmessage = ({ data }) => {
        if (data.id !== id) return;
        clearTimeout(timer);
        if (data.error) reject(new Error(data.error)); else resolve(data.result);
      };
      worker.onerror = event => { event.preventDefault(); clearTimeout(timer); reject(new Error('The C++ engine could not load. Reload the page and try again.')); };
      worker.postMessage({ id, command: 'generate', source: current.source, meta: { title: current.title || 'Untitled level', objective: current.objective }, options: { hidden: current.hidden } });
    });
  }

  /** `quiet` is for a toggle: the steps stay on screen and keep focus while the level rebuilds. */
  async function build({ quiet = false, focusToggle = null } = {}) {
    if (busy) { rebuildAfter = true; return; }
    busy = true; notice = { kind: '', text: '' };
    current.source = $('author-source').value; current.title = $('author-title').value; current.objective = $('author-objective').value;
    render();
    try {
      result = await generate();
      if (result.lesson) {
        const stale = applyEdits(result.lesson, current.edits);
        if (stale) result.warnings = [...result.warnings, { line: null, message: `${stale} of your edits belonged to steps that changed, so they no longer apply.` }];
      }
      built = true;
    } catch (error) {
      result = { ok: false, errors: [{ line: null, message: error.message }], warnings: [], moves: [], lesson: null }; built = false;
    }
    busy = false; dirty = false; reveal = !quiet;
    render();
    reveal = false;
    if (rebuildAfter) { rebuildAfter = false; build({ quiet: true, focusToggle }); return; }
    if (focusToggle) $('author-result').querySelector(`[data-toggle="${CSS.escape(focusToggle)}"]`)?.focus({ preventScroll: true });
    else if (!quiet) $('author-result').focus({ preventScroll: true });
  }

  function currentEdit(step) {
    const edit = current.edits[step.key] ??= {};
    edit.wrong ??= step.choices.slice(1).map((label, index) => ({ label, message: step.errors[index + 1] ?? '' }));
    return edit;
  }

  async function refreshLevels() {
    try { levels = await store.list(); } catch (error) { notice = { kind: 'error', text: error.message }; }
    renderLevels();
  }
  function renderLevels() {
    $('author-levels').innerHTML = levels.length ? levels.map(level => `<li><button class="author-level${level.id === current.id ? ' active' : ''}" data-open="${escape(level.id)}"><span>${escape(level.title)}</span><small class="status-${escape(level.status)}">${STATUS_NAMES[level.status] ?? escape(level.status)}${level.status === 'draft' && level.publishedVersion ? ', older version live' : ''}</small></button></li>`).join('') : '<li class="author-empty">No levels yet</li>';
  }

  const errorLine = () => dirty ? null : result?.errors.find(item => item.line)?.line ?? null;
  const expandedLine = () => result?.moves.find(move => move.key === expanded)?.line ?? null;

  /** Marks the line a step came from, or the line an error points at. */
  function paintMark() {
    const mark = $('author-mark'), line = hoverLine ?? expandedLine() ?? errorLine();
    mark.hidden = !line;
    if (!line) return;
    mark.style.transform = `translateY(${EDITOR_PADDING + (line - 1) * EDITOR_LINE - $('author-source').scrollTop}px)`;
    mark.classList.toggle('error', !hoverLine && !expandedLine());
  }
  function revealLine(line) {
    const input = $('author-source'), top = EDITOR_PADDING + (line - 1) * EDITOR_LINE;
    if (top < input.scrollTop || top + EDITOR_LINE > input.scrollTop + input.clientHeight) input.scrollTop = top - input.clientHeight / 2;
  }

  function renderEditor() {
    const input = $('author-source'), lines = input.value.split('\n').length;
    $('author-highlight').innerHTML = `${highlightLines(input.value).join('\n')}\n`;
    if (lines !== gutterLines) {
      gutterLines = lines;
      $('author-gutter').innerHTML = Array.from({ length: lines }, (_, index) => `<span>${index + 1}</span>`).join('');
    }
    syncScroll();
  }
  function syncScroll() {
    const input = $('author-source');
    $('author-highlight').scrollTop = input.scrollTop; $('author-highlight').scrollLeft = input.scrollLeft;
    $('author-gutter').style.transform = `translateY(${-input.scrollTop}px)`;
    paintMark();
  }

  function stepDetail(step) {
    const edit = current.edits[step.key], wrong = edit?.wrong ?? step.choices.slice(1).map((label, index) => ({ label, message: step.errors[index + 1] ?? '' }));
    return `<div class="author-detail" data-detail="${escape(step.key)}">
      <div class="author-correct"><span class="author-tag">Correct</span><code>${escape(step.choices[0])}</code><span aria-hidden="true">→</span><span class="sr-only">goes on</span><strong>${escape(destinationName(step.target, step.kind))}</strong><span class="author-from">Line ${step.line}</span></div>
      <div class="author-section">
        <h3>Wrong cards</h3>
        ${wrong.map((item, index) => `<div class="author-wrong"><label><span class="sr-only">Wrong card ${index + 1}</span><input data-wrong-label="${index}" value="${escape(item.label)}" maxlength="120" spellcheck="false" placeholder="Card text"></label><label><span class="sr-only">Feedback for wrong card ${index + 1}</span><textarea data-wrong-message="${index}" rows="2" maxlength="500" placeholder="What the student sees">${escape(item.message)}</textarea></label><button class="author-remove" data-remove-wrong="${index}" aria-label="Remove wrong card ${index + 1}" title="Remove">×</button></div>`).join('')}
        <button class="author-add" data-add-wrong>+ Add wrong card</button>
      </div>
      <div class="author-texts">
        <label class="author-section"><h3>Hint</h3><textarea data-edit="hint" rows="3" maxlength="1000">${escape(step.hint)}</textarea></label>
        <label class="author-section"><h3>After a correct move</h3><textarea data-edit="explanation" rows="3" maxlength="1000">${escape(step.explanation)}</textarea></label>
      </div>
    </div>`;
  }

  /** Feedback text is the main thing edited here, so a box always shows all of it. */
  function fitText(box) {
    if (!box.scrollHeight) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight + 2}px`;
  }

  function renderResult() {
    const panel = $('author-result'), moves = result?.moves ?? [];
    panel.classList.toggle('stale', dirty && moves.length > 0);
    panel.classList.toggle('building', busy && moves.length > 0);
    // A rebuild with steps on screen leaves them there, so toggling one does not flash the list.
    if (busy && moves.length) return;
    if (busy || !result) {
      panel.innerHTML = `<div class="author-steps-heading panel-header"><h2>Steps</h2></div><p class="author-placeholder">${busy ? 'Running your program…' : 'No steps yet'}</p>`;
      return;
    }
    const errors = result.errors.map(item => `<li>${item.line ? `<button class="text-button" data-goto-line="${item.line}">Line ${item.line}</button> ` : ''}${escape(item.message)}</li>`).join('');
    const warnings = result.warnings.map(item => `<li>${item.line ? `Line ${item.line}: ` : ''}${escape(item.message)}</li>`).join('');
    const byKey = new Map((result.lesson?.steps ?? []).map(step => [step.key, step]));
    const shownCount = moves.filter(move => !move.hidden).length;
    let number = 0;
    const rows = moves.map((move, index) => {
      const step = byKey.get(move.key), open = expanded === move.key && step;
      if (!move.hidden) number += 1;
      const region = step ? regionOf(step.target) : 'none';
      const summary = `<span class="author-num">${move.hidden ? '–' : number}</span><code class="author-card">${escape(move.card)}</code>${step ? `<span class="author-dest">${escape(destinationName(step.target, step.kind))}</span>${CHEVRON}` : '<span class="author-skipped">Skipped</span>'}`;
      return `<li class="author-step region-${region}${move.hidden ? ' hidden-step' : ''}${open ? ' open' : ''}" data-line="${move.line}" style="--i:${Math.min(index, 16)}"${move.hidden && move.defaultHidden ? ` title="${escape(move.defaultHidden)}"` : ''}>
        <div class="author-step-row">
          ${step ? `<button class="author-step-main" data-expand="${escape(move.key)}" aria-expanded="${!!open}">${summary}</button>` : `<div class="author-step-main">${summary}</div>`}
          <label class="author-switch" title="${move.hidden ? 'Include this step' : 'Skip this step'}"><input type="checkbox" data-toggle="${escape(move.key)}"${move.hidden ? '' : ' checked'}><i aria-hidden="true"></i><span class="sr-only">Include line ${move.line}: ${escape(move.card)}</span></label>
        </div>${open ? stepDetail(step) : ''}</li>`;
    }).join('');
    panel.innerHTML = `<div class="author-steps-heading panel-header"><h2>${moves.length ? `${shownCount} step${shownCount === 1 ? '' : 's'}` : 'Steps'}</h2></div>
      ${errors ? `<div class="author-message error" role="alert"><strong>This level can’t be built yet</strong><ul>${errors}</ul></div>` : ''}
      ${warnings ? `<div class="author-message warning"><strong>Worth checking</strong><ul>${warnings}</ul></div>` : ''}
      ${rows ? `<ol class="author-steps${reveal ? ' reveal' : ''}">${rows}</ol>` : ''}`;
    panel.querySelectorAll('.author-detail textarea').forEach(fitText);
  }

  function renderNotice() {
    $('author-notice').textContent = notice.text; $('author-notice').className = `author-notice ${notice.kind}`;
    $('author-notice').hidden = !notice.text;
    clearTimeout(noticeTimer);
    if (notice.kind === 'success') noticeTimer = setTimeout(() => { notice = { kind: '', text: '' }; renderNotice(); }, 5000);
  }
  function renderControls() {
    const ready = built && !dirty && result?.ok && !busy;
    const build = $('author-build');
    build.disabled = busy; build.textContent = busy ? 'Building…' : result ? 'Rebuild level' : 'Build level';
    // Only one primary action at a time: build until the steps are current, then publish.
    build.className = ready ? 'secondary' : 'primary';
    $('author-play').disabled = !ready; $('author-save').disabled = !ready; $('author-publish').disabled = !ready;
    $('author-retire').hidden = !levels.some(level => level.id === current.id && (level.status === 'published' || level.publishedVersion));
    $('author-status').hidden = !current.status;
    $('author-status').textContent = STATUS_NAMES[current.status] ?? '';
    $('author-status').className = `author-status status-${current.status ?? 'none'}`;
    $('author-storage').hidden = store.remote;
    $('author-storage').textContent = 'Levels are saved in this browser only.';
    $('author-goal').hidden = !result?.moves.length;
  }
  function render() {
    $('author-title').value = current.title; $('author-objective').value = current.objective; $('author-file').value = current.fileName;
    if ($('author-source').value !== current.source && document.activeElement !== $('author-source')) $('author-source').value = current.source;
    renderEditor(); renderLevels(); renderResult(); renderControls(); renderNotice(); paintMark();
  }

  const lessonToSave = () => ({ ...publishableLesson(result.lesson), title: current.title.trim(), navTitle: current.title.trim(), objective: current.objective.trim(), fileName: cleanFileName(current.fileName) });
  function blocked() {
    current.title = $('author-title').value; current.objective = $('author-objective').value;
    const problems = levelProblems({ title: $('author-title').value, lesson: result?.lesson });
    if (problems.length) {
      notice = { kind: 'error', text: problems.slice(0, 3).join(' ') }; render();
      if (!current.title.trim()) $('author-title').focus();
      return true;
    }
    return false;
  }
  async function save({ quiet = false } = {}) {
    if (blocked()) return false;
    try {
      const level = await store.save({ id: current.id, title: current.title.trim(), objective: current.objective.trim(), lesson: lessonToSave(), authoring: { hidden: current.hidden, edits: current.edits } });
      Object.assign(current, { id: level.id, status: level.status, version: level.version });
      if (!quiet) notice = { kind: 'success', text: 'Saved as a draft. Students can’t see it until you publish.' };
      await refreshLevels();
      render(); return true;
    } catch (error) { notice = { kind: 'error', text: error.message }; render(); return false; }
  }
  function reset(level) {
    current = level; $('author-source').value = current.source; $('author-source').scrollTop = 0;
    expanded = null; hoverLine = null; result = null; built = false; dirty = false; notice = { kind: '', text: '' };
  }
  function open(level) {
    reset({ id: level.id, title: level.title, objective: level.objective ?? level.lesson?.objective ?? '', fileName: cleanFileName(level.lesson?.fileName), source: level.lesson?.source ?? STARTER, hidden: level.authoring?.hidden ?? {}, edits: level.authoring?.edits ?? {}, status: level.status, version: level.version });
    render(); build();
  }
  function goToLine(line) {
    const input = $('author-source'), parts = input.value.split('\n');
    const start = parts.slice(0, line - 1).reduce((sum, text) => sum + text.length + 1, 0);
    input.focus(); input.setSelectionRange(start, start + (parts[line - 1]?.length ?? 0));
    revealLine(line); syncScroll();
  }

  $('author-source').value = current.source;
  $('author-file').addEventListener('input', () => { current.fileName = $('author-file').value; });
  $('author-file').addEventListener('change', () => { current.fileName = cleanFileName($('author-file').value); $('author-file').value = current.fileName; });
  $('author-source').addEventListener('input', () => {
    current.source = $('author-source').value; built = false; dirty = true;
    renderEditor(); renderControls();
    $('author-result').classList.toggle('stale', !!result?.moves.length);
  });
  $('author-source').addEventListener('scroll', syncScroll);
  // Pasting a program is the whole job, so the steps appear without another click.
  $('author-source').addEventListener('paste', () => setTimeout(() => build()));
  $('author-source').addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); build(); } });
  $('author-build').addEventListener('click', () => build());
  $('author-new').addEventListener('click', () => { reset(blank()); render(); $('author-title').focus(); });
  $('author-exit').addEventListener('click', () => onExit());
  $('author-play').addEventListener('click', () => {
    if (blocked()) return;
    onPlay({ ...lessonToSave(), id: 'preview', title: current.title.trim() || 'Untitled level', navTitle: `Preview: ${current.title.trim() || 'Untitled level'}`, preview: true });
  });
  $('author-save').addEventListener('click', () => save());
  $('author-publish').addEventListener('click', async () => {
    if (!await save({ quiet: true })) return;
    try {
      await store.publish(current.id); current.status = 'published';
      notice = { kind: 'success', text: `“${current.title.trim()}” is live. Students will see it in Memory Mapper.` };
      await refreshLevels(); onPublished(); render();
    } catch (error) { notice = { kind: 'error', text: error.message }; render(); }
  });
  $('author-retire').addEventListener('click', async () => {
    try {
      await store.retire(current.id); current.status = 'retired';
      notice = { kind: 'success', text: 'Unpublished. Students no longer see this level; their past attempts are kept.' };
      await refreshLevels(); onPublished(); render();
    } catch (error) { notice = { kind: 'error', text: error.message }; render(); }
  });
  $('author-levels').addEventListener('click', event => {
    const button = event.target.closest('[data-open]');
    const level = button && levels.find(item => item.id === button.dataset.open);
    if (level) open(level);
  });
  const panel = $('author-result');
  panel.addEventListener('mouseover', event => {
    const line = Number(event.target.closest('[data-line]')?.dataset.line) || null;
    if (line !== hoverLine) { hoverLine = line; paintMark(); }
  });
  panel.addEventListener('mouseleave', () => { hoverLine = null; paintMark(); });
  panel.addEventListener('change', event => {
    const key = event.target.dataset.toggle;
    if (!key) return;
    current.hidden[key] = !event.target.checked;
    build({ quiet: true, focusToggle: key });
  });
  panel.addEventListener('click', event => {
    const line = event.target.closest('[data-goto-line]');
    if (line) { goToLine(Number(line.dataset.gotoLine)); return; }
    const expand = event.target.closest('[data-expand]');
    if (expand) {
      const key = expand.dataset.expand;
      expanded = expanded === key ? null : key;
      renderResult(); paintMark();
      if (expanded) { revealLine(expandedLine()); syncScroll(); }
      panel.querySelector(`[data-expand="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
      return;
    }
    const detail = event.target.closest('[data-detail]');
    const step = detail && result?.lesson?.steps.find(item => item.key === detail.dataset.detail);
    if (!step) return;
    const edit = currentEdit(step);
    const removing = event.target.closest('[data-remove-wrong]');
    if (event.target.closest('[data-add-wrong]')) edit.wrong.push({ label: '', message: '' });
    else if (removing) edit.wrong.splice(Number(removing.dataset.removeWrong), 1);
    else return;
    applyEdits(result.lesson, { [step.key]: edit });
    renderResult();
  });
  panel.addEventListener('input', event => {
    if (event.target.matches('textarea')) fitText(event.target);
    const detail = event.target.closest('[data-detail]');
    const step = detail && result?.lesson?.steps.find(item => item.key === detail.dataset.detail);
    if (!step) return;
    const edit = currentEdit(step), { wrongLabel, wrongMessage, edit: field } = event.target.dataset;
    if (wrongLabel !== undefined) edit.wrong[Number(wrongLabel)].label = event.target.value;
    else if (wrongMessage !== undefined) edit.wrong[Number(wrongMessage)].message = event.target.value;
    else if (field) edit[field] = event.target.value;
    else return;
    applyEdits(result.lesson, { [step.key]: edit });
  });
  return {
    enter() { refreshLevels(); render(); },
    /** Returning from a student preview keeps the level as it was. */
    resume() { render(); }
  };
}
