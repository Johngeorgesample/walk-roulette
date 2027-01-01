import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type LngLat, repeatedPath } from '../src/metrics.ts';

const M = 1 / 111_195;
const at = (x: number, y: number): LngLat => [x * M, y * M];

test('a clean block loop has almost no repeated path', () => {
  const block = [at(0, 0), at(400, 0), at(400, 400), at(0, 400), at(0, 0)];
  assert.ok(repeatedPath(block).share < 0.02);
});

test('an out-and-back is about half repeated', () => {
  const { share } = repeatedPath([at(0, 0), at(800, 0), at(0, 0)]);
  assert.ok(share > 0.45 && share < 0.51, String(share));
});

test('returning on the opposite sidewalk still counts as repeated', () => {
  const { share } = repeatedPath([at(0, 0), at(800, 0), at(800, 9), at(0, 9)]);
  assert.ok(share > 0.45, String(share));
});

test('a parallel street one short block away is not a repeat', () => {
  const { share } = repeatedPath([at(0, 0), at(800, 0), at(800, 40), at(0, 40)]);
  assert.equal(share, 0);
});
