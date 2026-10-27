// Small C++ tokenizer for display only. It colors text; it never decides meaning.
const keywords = new Set(['alignas', 'alignof', 'and', 'asm', 'break', 'case', 'catch', 'class', 'const', 'constexpr',
  'const_cast', 'continue', 'default', 'delete', 'do', 'dynamic_cast', 'else', 'enum', 'explicit', 'export', 'extern',
  'false', 'for', 'friend', 'goto', 'if', 'inline', 'mutable', 'namespace', 'new', 'noexcept', 'not', 'nullptr',
  'operator', 'or', 'private', 'protected', 'public', 'reinterpret_cast', 'return', 'sizeof', 'static', 'static_cast',
  'struct', 'switch', 'template', 'this', 'throw', 'true', 'try', 'typedef', 'typename', 'union', 'using', 'virtual',
  'volatile', 'while', 'NULL']);
const types = new Set(['auto', 'bool', 'char', 'double', 'float', 'int', 'long', 'short', 'signed', 'unsigned', 'void',
  'size_t', 'string', 'std', 'vector', 'wchar_t']);
const rules = [
  ['comment', /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y],
  ['preprocessor', /#[ \t]*\w+(?:[ \t]*<[^>\n]*>)?/y],
  ['string', /"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?/y],
  ['number', /(?:0[xX][\da-fA-F']+|0[bB][01']+|(?:\d[\d']*\.?[\d']*|\.\d[\d']*)(?:[eE][+-]?\d+)?)[uUlLfF]*/y],
  ['word', /[A-Za-z_]\w*/y],
  ['space', /\s+/y],
  ['operator', /->|\+\+|--|<<=?|>>=?|[<>!=]=|&&|\|\||::|[-+*/%=&|^~!<>?:]/y],
  ['punctuation', /[()[\]{};,.]/y]
];

/** Split source into [kind, text] tokens. Unknown characters become plain text. */
export function tokenize(source) {
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    let matched = null;
    for (const [kind, pattern] of rules) {
      pattern.lastIndex = index;
      const match = pattern.exec(source);
      if (match && match[0]) { matched = [kind, match[0]]; break; }
    }
    if (!matched) matched = ['plain', source[index]];
    if (matched[0] === 'word') {
      const word = matched[1];
      const after = source.slice(index + word.length).match(/^\s*(\(|<)/);
      matched[0] = keywords.has(word) ? 'keyword' : types.has(word) ? 'type' : after?.[1] === '(' ? 'function' : 'identifier';
    }
    tokens.push(matched);
    index += matched[1].length;
  }
  return tokens;
}

const escape = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));

/**
 * Highlighted HTML for each source line. Tokens that span lines (block comments)
 * are split so every line stays independently renderable. Identifiers listed in
 * `marked` are wrapped in <mark class="code-reference">.
 */
export function highlightLines(source, marked = new Set()) {
  const lines = [''];
  for (const [kind, text] of tokenize(source)) {
    text.split('\n').forEach((part, index) => {
      if (index) lines.push('');
      if (!part) return;
      if (kind === 'identifier' && marked.has(part)) lines[lines.length - 1] += `<mark class="code-reference tok-identifier">${escape(part)}</mark>`;
      else if (kind === 'space' || kind === 'plain') lines[lines.length - 1] += escape(part);
      else lines[lines.length - 1] += `<span class="tok-${kind}">${escape(part)}</span>`;
    });
  }
  return lines;
}
