// Validation is shared by every input method: mouse, keyboard, and drag/drop.
export function validateMove({ mode, ready, solved, choice, target, step }) {
  if (mode !== 'guided' || !ready || solved) return { accepted: false, reason: 'locked' };
  if (choice === null) return { accepted: false, reason: 'selection' };
  if (choice !== 0) return { accepted: false, reason: 'action' };
  if (target !== step.target) return { accepted: false, reason: 'destination' };
  return { accepted: true };
}
