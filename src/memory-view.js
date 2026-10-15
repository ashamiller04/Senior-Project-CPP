// Presentation helpers consume snapshots without performing program reads.
export const formatAddress = address => `0x${address.toString(16).toUpperCase()}`;

export function flattenObjects(objects = []) {
  return objects.flatMap(object => [object, ...flattenObjects(object.children)]);
}

export function visibleObjects(state) {
  return flattenObjects([
    ...(state?.frames || []).filter(frame => !frame.library).flatMap(frame => frame.objects),
    ...(state?.heap || []),
    ...(state?.statics || []).filter(object => !object.library)
  ]);
}

export function storageRange(object) {
  return { start: object.address, end: object.address + object.size - 1, size: object.size };
}

export function pointerDetails(object, objects) {
  const target = object.initialized && object.valid && !object.onePast
    ? objects.find(candidate => candidate.id === object.target) : null;
  return {
    storedAddress: object.initialized ? object.value : null,
    target,
    peers: target ? objects.filter(candidate => candidate.id !== object.id && candidate.kind === 'pointer'
      && candidate.initialized && candidate.valid && candidate.target === target.id) : [],
    state: !object.initialized ? 'uninitialized' : object.value === 0 ? 'null'
      : !object.valid ? 'dangling or invalid' : object.onePast ? 'one past end' : target ? 'live' : 'outside displayed memory'
  };
}
