import assert from 'node:assert/strict';
import test from 'node:test';
import { cubicLength, cubicPoint, makeNodes, orthogonalRoute, splitCubic } from './geometry.ts';

test('cubic integration returns exact straight-segment lengths and endpoints', () => {
  const line = [{ x: 0, y: 0 }, { x: 25, y: 0 }, { x: 75, y: 0 }, { x: 100, y: 0 }];
  assert.ok(Math.abs(cubicLength(line) - 100) < 1e-9);
  const curve = [{ x: 0, y: 0 }, { x: 25, y: 40 }, { x: 75, y: 40 }, { x: 100, y: 30 }];
  assert.deepEqual(cubicPoint(curve, 1), { x: 100, y: 30 });
});

test('De Casteljau split preserves the original cubic at each half parameter', () => {
  const curve = [{ x: 0, y: 0 }, { x: 20, y: 60 }, { x: 80, y: -30 }, { x: 100, y: 20 }];
  const [left, right] = splitCubic(curve, 0.37);
  assert.deepEqual(left[3], right[0]);
  for (let index = 0; index <= 10; index += 1) {
    const t = index / 10;
    const original = cubicPoint(curve, 0.37 * t);
    const splitPoint = cubicPoint(left, t);
    assert.ok(Math.hypot(original.x - splitPoint.x, original.y - splitPoint.y) < 1e-9);
  }
  assert.equal(makeNodes([{ x: 0, y: 0 }, { x: 20, y: 20 }])[1].smooth, false);
});

test('orthogonal routing goes around expanded shape bounds', () => {
  const [start, end] = makeNodes([{ x: 0, y: 0 }, { x: 200, y: 0 }]);
  const route = orthogonalRoute(start, end, [{ id: 'block', x: 80, y: -20, w: 40, h: 40 }]);
  assert.ok(route.length > 2);
  let length = 0;
  for (let index = 1; index < route.length; index += 1) {
    const a = route[index - 1];
    const b = route[index];
    assert.ok(a.x === b.x || a.y === b.y);
    length += Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (a.y === b.y && a.y > -38 && a.y < 38) {
      assert.ok(Math.max(a.x, b.x) <= 62 || Math.min(a.x, b.x) >= 138);
    }
    if (a.x === b.x && a.x > 62 && a.x < 138) {
      assert.ok(Math.max(a.y, b.y) <= -38 || Math.min(a.y, b.y) >= 38);
    }
  }
  assert.equal(length, 276);
});
