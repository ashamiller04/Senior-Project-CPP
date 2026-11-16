// The login page's example program, which slowly steps through itself behind the form.
// A general example, so the login page does not stand for any one game.
import { highlightLines } from './cpp-highlight.js';

export const LOGIN_SECRET = 'Hp!Hbupst';
export const LOGIN_PROGRAM = `#include <iostream>
#include <string>
using namespace std;

int main() {
  string secret = "${LOGIN_SECRET}";
  for (char c : secret) {
    char letter = c - 1;
    cout << letter;
  }
  cout << endl;
  return 0;
}`;
export const LOGIN_OUTPUT = 'Go Gators';

const ROW = { secret: 5, loop: 6, letter: 7, print: 8, newline: 10, end: 11 };
// Rows are zero-based, and each note shows the value after that line runs.
export const LOGIN_TRACE = [
  { row: ROW.secret },
  ...[...LOGIN_SECRET].flatMap((char, index) => {
    const letter = LOGIN_OUTPUT[index];
    return [
      { row: ROW.loop, note: `c = '${char}'` },
      { row: ROW.letter, note: `letter = '${letter}'` },
      { row: ROW.print, prints: LOGIN_OUTPUT.slice(0, index + 1) }
    ];
  }),
  { row: ROW.newline },
  { row: ROW.end }
];
// Slow and calm so the sign-in card stays the focus.
const STEP_MS = 1600, PAUSE_MS = 9000;

export function createLoginCode(container, output, isBusy = () => false) {
  container.innerHTML = highlightLines(LOGIN_PROGRAM).map((line, index) => `<div class="login-code-line"><span>${index + 1}</span><code>${line}</code></div>`).join('');
  const lines = [...container.children];
  output.textContent = LOGIN_OUTPUT;
  let timer = 0, running = false;
  const clearMarks = () => {
    for (const line of lines) {
      line.classList.remove('running');
      line.querySelector('.login-code-note')?.remove();
    }
  };
  const show = ({ row, note, prints }) => {
    clearMarks();
    lines[row].classList.add('running');
    if (note) {
      const label = document.createElement('span');
      label.className = 'login-code-note';
      label.textContent = `// ${note}`;
      lines[row].append(label);
    }
    if (prints) output.textContent = prints;
  };
  const play = index => {
    if (index === LOGIN_TRACE.length) {
      clearMarks();
      timer = setTimeout(replay, PAUSE_MS);
      return;
    }
    if (index === 0) output.textContent = '';
    show(LOGIN_TRACE[index]);
    timer = setTimeout(() => play(index + 1), STEP_MS);
  };
  // Stay still while someone is filling in the form.
  const replay = () => { if (isBusy()) timer = setTimeout(replay, PAUSE_MS); else play(0); };
  return {
    start() {
      if (running || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      running = true;
      timer = setTimeout(replay, 600);
    },
    stop() {
      running = false;
      clearTimeout(timer);
      clearMarks();
      output.textContent = LOGIN_OUTPUT;
    }
  };
}
