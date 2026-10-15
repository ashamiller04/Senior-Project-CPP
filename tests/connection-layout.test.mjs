import test from 'node:test';
import assert from 'node:assert/strict';
import { routeConnection, segmentIntersectsBox } from '../src/connection-layout.js';

const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height });
function check(input) {
  const points = routeConnection({ width: 700, height: 650, ...input });
  assert.ok(points, 'A clear route must be found');
  const onEdge = (point, rectangle) =>
    ((point.x === rectangle.left || point.x === rectangle.right) && point.y >= rectangle.top && point.y <= rectangle.bottom) ||
    ((point.y === rectangle.top || point.y === rectangle.bottom) && point.x >= rectangle.left && point.x <= rectangle.right);
  assert.ok(onEdge(points[0], input.source));
  assert.ok(onEdge(points.at(-1), input.target));
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1], b = points[index];
    assert.ok(a.x === b.x || a.y === b.y);
    assert.ok(![input.source, input.target, ...(input.obstacles || [])].some(obstacle => segmentIntersectsBox(a, b, obstacle)), 'Routes must avoid values and labels');
  }
  return points;
}

test('Adjacent pointer and array element connect directly instead of looping around the frame', () => {
  const points = check({ source: box(140, 120, 112, 80), target: box(320, 150, 84, 48) });
  assert.equal(points.length, 2);
  assert.equal(points[0].x, 252);
  assert.equal(points[1].x, 320);
});

test('A pointer to an earlier local uses its facing edge', () => {
  const points = check({ source: box(230, 120, 112, 80), target: box(110, 120, 58, 48) });
  assert.equal(points.length, 2);
  assert.equal(points[0].x, 230);
  assert.equal(points[1].x, 168);
});

test('Stacked phone layouts route around labels and intervening values', () => {
  check({ source: box(160, 100, 112, 80), target: box(80, 400, 84, 48), obstacles: [box(160, 185, 112, 25), box(70, 325, 240, 24), box(75, 370, 240, 22)] });
});

test('Copied pointers can share one target without crossing each other’s values', () => {
  const first = box(50, 130, 112, 80), copy = box(180, 130, 112, 80), target = box(410, 140, 58, 48);
  const labels = [box(50, 108, 112, 18), box(180, 108, 112, 18), box(50, 215, 112, 20), box(180, 215, 112, 20)];
  check({ source: first, target, obstacles: [copy, ...labels] });
  check({ source: copy, target, obstacles: [first, ...labels] });
});

test('Connections are deterministic and independent of object order or authored names', () => {
  const source = box(40, 60, 100, 70), target = box(450, 230, 100, 50);
  const obstacles = [box(210, 40, 80, 170), box(180, 270, 250, 30)];
  assert.deepEqual(check({ source, target, obstacles }), check({ source, target, obstacles: [...obstacles].reverse() }));
});

test('An enclosed target has no fabricated route through its label', () => {
  assert.equal(routeConnection({ width: 500, height: 400, source: box(30, 40, 80, 50), target: box(300, 180, 50, 40), obstacles: [box(280, 160, 90, 80)] }), null);
});

test('Pointers can enter interior array cells beside their index labels', () => {
  check({
    source: box(70, 330, 112, 80), target: box(250, 130, 84, 48),
    obstacles: [box(166, 130, 84, 48), box(334, 130, 84, 48), box(280, 108, 24, 18), box(260, 183, 65, 20)]
  });
});
