// The login page's example program, shown still so the form stays the focus.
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

export function renderLoginCode(container, output) {
  container.innerHTML = highlightLines(LOGIN_PROGRAM).map((line, index) => `<div class="login-code-line"><span>${index + 1}</span><code>${line}</code></div>`).join('');
  output.textContent = LOGIN_OUTPUT;
}
