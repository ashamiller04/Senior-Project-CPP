// Orthogonal routes use rendered rectangles, independent of lesson names or memory semantics.
/** @typedef {{left: number, top: number, right: number, bottom: number}} Rectangle */
const middle = (a, b) => (a + b) / 2;
const inside = (point, box) => point.x > box.left && point.x < box.right && point.y > box.top && point.y < box.bottom;
const expand = (box, gap) => ({ left: box.left - gap, right: box.right + gap, top: box.top - gap, bottom: box.bottom + gap });
const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

export function segmentIntersectsBox(a, b, box) {
  if (a.x === b.x) return a.x > box.left && a.x < box.right && Math.max(a.y, b.y) > box.top && Math.min(a.y, b.y) < box.bottom;
  if (a.y === b.y) return a.y > box.top && a.y < box.bottom && Math.max(a.x, b.x) > box.left && Math.min(a.x, b.x) < box.right;
  throw new Error('Connection segments must be orthogonal');
}

class Queue {
  items = [];
  push(item) {
    const items = this.items; let index = items.length; items.push(item);
    while (index) {
      const parent = (index - 1) >> 1;
      if (items[parent].score <= item.score) break;
      items[index] = items[parent]; index = parent;
    }
    items[index] = item;
  }
  pop() {
    const items = this.items, first = items[0], last = items.pop();
    if (items.length) {
      let index = 0;
      while (index * 2 + 1 < items.length) {
        let child = index * 2 + 1;
        if (child + 1 < items.length && items[child + 1].score < items[child].score) child++;
        if (items[child].score >= last.score) break;
        items[index] = items[child]; index = child;
      }
      items[index] = last;
    }
    return first;
  }
}

function ports(box, sharedX, sharedY, stub) {
  const insetX = Math.min(10, (box.right - box.left) / 3), insetY = Math.min(10, (box.bottom - box.top) / 3);
  const xs = [...new Set([middle(box.left, box.right), sharedX, box.left + insetX, box.right - insetX].filter(Number.isFinite))];
  const ys = [...new Set([middle(box.top, box.bottom), sharedY, box.top + insetY, box.bottom - insetY].filter(Number.isFinite))];
  return [
    ...ys.flatMap(y => [
      { anchor: { x: box.right, y }, point: { x: box.right + stub, y }, axis: 0 },
      { anchor: { x: box.left, y }, point: { x: box.left - stub, y }, axis: 0 }
    ]),
    ...xs.flatMap(x => [
      { anchor: { x, y: box.bottom }, point: { x, y: box.bottom + stub }, axis: 1 },
      { anchor: { x, y: box.top }, point: { x, y: box.top - stub }, axis: 1 }
    ])
  ];
}

function simplify(points) {
  const result = [];
  for (const point of points) {
    if (result.length && distance(point, result.at(-1)) < 0.01) continue;
    while (result.length > 1) {
      const a = result.at(-2), b = result.at(-1);
      if (!((a.x === b.x && b.x === point.x) || (a.y === b.y && b.y === point.y))) break;
      result.pop();
    }
    result.push(point);
  }
  return result;
}

/**
 * Coordinates and clearance are pixels relative to the same canvas origin.
 * @param {{source: Rectangle, target: Rectangle, obstacles?: Rectangle[], width: number, height: number, clearance?: number}} options
 * @returns {{x: number, y: number}[] | null} Edge-to-edge vertices, or null if no clear route exists.
 */
export function routeConnection({ source, target, obstacles = [], width, height, clearance = 6 }) {
  const stub = clearance + 4, bendCost = 22;
  const overlap = (a, b, low, high) => {
    const start = Math.max(a[low], b[low]) + 8, end = Math.min(a[high], b[high]) - 8;
    return start <= end ? Math.max(start, Math.min(end, middle(middle(a[low], a[high]), middle(b[low], b[high])))) : undefined;
  };
  const sharedX = overlap(source, target, 'left', 'right'), sharedY = overlap(source, target, 'top', 'bottom');
  const boxes = [source, target, ...obstacles].map(box => expand(box, clearance));
  const inBounds = point => point.x >= 2 && point.y >= 2 && point.x <= width - 2 && point.y <= height - 2;
  const validPorts = (box, ownIndex) => ports(box, sharedX, sharedY, stub).filter(port =>
    inBounds(port.point) && !boxes.some((other, index) => index !== ownIndex && segmentIntersectsBox(port.anchor, port.point, other)) &&
    !boxes.some(other => inside(port.point, other)));
  const starts = validPorts(source, 0), ends = validPorts(target, 1);
  if (!starts.length || !ends.length) return null;
  const coordinates = axis => [...new Set([
    2, axis === 'x' ? width - 2 : height - 2,
    ...starts.concat(ends).map(port => port.point[axis]),
    ...boxes.flatMap(box => axis === 'x' ? [box.left, box.right] : [box.top, box.bottom])
  ].filter(value => value >= 2 && value <= (axis === 'x' ? width : height) - 2))].sort((a, b) => a - b);
  const xs = coordinates('x'), ys = coordinates('y'), columns = xs.length;
  const node = point => ys.indexOf(point.y) * columns + xs.indexOf(point.x);
  const position = id => ({ x: xs[id % columns], y: ys[Math.floor(id / columns)] });
  const valid = new Map(), parents = new Map(), costs = new Map(), queue = new Queue();
  const isValid = id => {
    if (!valid.has(id)) valid.set(id, !boxes.some(box => inside(position(id), box)));
    return valid.get(id);
  };
  const estimate = point => Math.min(...ends.map(end => distance(point, end.point))) + stub;
  const goals = new Map();
  for (const end of ends) {
    const id = node(end.point);
    if (!goals.has(id)) goals.set(id, []);
    goals.get(id).push(end);
  }
  for (const start of starts) {
    const state = node(start.point) * 2 + start.axis;
    costs.set(state, stub); parents.set(state, { start });
    queue.push({ state, cost: stub, score: stub + estimate(start.point) });
  }
  let best = null;
  while (queue.items.length) {
    const current = queue.pop();
    if (best && current.score >= best.cost) break;
    if (costs.get(current.state) !== current.cost) continue;
    const id = Math.floor(current.state / 2), axis = current.state % 2, point = position(id);
    for (const end of goals.get(id) || []) {
      const cost = current.cost + stub + (axis === end.axis ? 0 : bendCost);
      if (!best || cost < best.cost) best = { state: current.state, end, cost };
    }
    const x = id % columns, y = Math.floor(id / columns);
    const neighbors = [x ? id - 1 : -1, x < columns - 1 ? id + 1 : -1, y ? id - columns : -1, y < ys.length - 1 ? id + columns : -1];
    for (const next of neighbors) {
      if (next < 0 || !isValid(next)) continue;
      const destination = position(next), nextAxis = point.x === destination.x ? 1 : 0;
      if (boxes.some(box => segmentIntersectsBox(point, destination, box))) continue;
      const state = next * 2 + nextAxis, cost = current.cost + distance(point, destination) + (axis === nextAxis ? 0 : bendCost);
      if (cost >= (costs.get(state) ?? Infinity)) continue;
      costs.set(state, cost); parents.set(state, { previous: current.state });
      queue.push({ state, cost, score: cost + estimate(destination) });
    }
  }
  if (!best) return null;
  const points = [best.end.anchor, best.end.point];
  let state = best.state;
  while (true) {
    points.push(position(Math.floor(state / 2)));
    const parent = parents.get(state);
    if (parent.start) { points.push(parent.start.anchor); break; }
    state = parent.previous;
  }
  return simplify(points.reverse());
}

export const connectionPath = points => points.map((point, index) => `${index ? 'L' : 'M'}${point.x},${point.y}`).join(' ');
