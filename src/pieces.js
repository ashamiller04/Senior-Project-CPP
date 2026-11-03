// Descriptions of possible moves, independent of which move is correct.
export function describePiece(label) {
  let match;
  if ((match = label.match(/^delete(\[\])? (.+)$/))) return { title: match[1] ? 'Remove array' : 'Remove value', subject: match[2], subjectType: 'Pointer', visual: match[1] ? 'remove-array' : 'remove-value' };
  if ((match = label.match(/^(.+) = nullptr$/))) return { title: 'Set to nullptr', subject: match[1], subjectType: 'Pointer', visual: 'null' };
  if ((match = label.match(/^(Remove|Keep) (.+) from stack$/)) || (match = label.match(/^(Keep) (.+) on stack$/))) return { title: `${match[1]} function`, subject: match[2], subjectType: 'Function', visual: match[1] === 'Remove' ? 'remove-frame' : 'frame' };
  if ((match = label.match(/^(?:Start )?([\w]+\(.*\))$/)) && !label.startsWith('new ')) return { title: 'Call function', subject: match[1], subjectType: 'Function', visual: 'add-frame' };
  if ((match = label.match(/^(.+) → (.+)$/))) return { title: 'Pointer', subject: match[1], visual: 'pointer', payload: match[2] };
  if ((match = label.match(/^(.+) names (.+)$/))) return { title: 'Reference', subject: match[1], visual: 'alias', payload: match[2] };
  if ((match = label.match(/^new int\((\d+)\)$/))) return { title: 'Allocate integer', subject: 'int', visual: 'value', payload: match[1], operation: 'allocate' };
  if ((match = label.match(/^new (\w+)\((.+)\)$/))) return { title: `Allocate ${match[1]}`, subject: match[1], visual: 'value', payload: match[2], operation: 'allocate' };
  if ((match = label.match(/^(?:new )?(\w+)\[(\d+)\]$/))) return { title: 'Allocate array', subject: `${match[1]}[]`, visual: 'array', payload: match[2], operation: 'allocate' };
  if ((match = label.match(/^(.+) (?:goes|go) out of scope$/))) return { title: 'End scope', subject: match[1], subjectType: 'Variable', visual: 'remove-value' };
  if ((match = label.match(/^(\w+) uninitialized$/))) return { title: 'Declare variable', subject: match[1], visual: 'value', payload: '?' };
  if ((match = label.match(/^([\w.]+) : (\w+)$/))) return { title: 'Create local object', subject: match[1], visual: 'frame', payload: match[2] };
  if ((match = label.match(/^new ([A-Z]\w*)$/))) return { title: 'Allocate object', subject: match[1], visual: 'frame', operation: 'allocate' };
  if ((match = label.match(/^new (\w+)$/))) return { title: `Allocate ${match[1]}`, subject: match[1], visual: 'value', payload: '?', operation: 'allocate' };
  if ((match = label.match(/^(\w+) = \{(.*)\}$/))) return { title: 'Initialize array', subject: `${match[1]} {${match[2]}}`, visual: 'array', payload: String(match[2].split(',').filter(value => value.trim()).length) };
  if ((match = label.match(/^(.+) = (-?\d*\.?\d+|'.')$/))) return { title: 'Set value', subject: match[1], visual: 'value', payload: match[2] };
  if ((match = label.match(/^(.+) = (0x[\da-f]+)$/i))) return { title: 'Set pointer', subject: match[1], visual: 'pointer', payload: match[2] };
  if ((match = label.match(/^keep (.+)$/i))) return { title: 'Keep variable', subject: match[1], visual: 'value', payload: '—' };
  return { title: 'Operation', subject: label, visual: 'frame' };
}

export function pieceName(piece) {
  return `${piece.title}: ${piece.subjectType ? `${piece.subjectType.toLowerCase()} ` : ''}${piece.subject}${piece.payload ? `, ${piece.payload}` : ''}`;
}
