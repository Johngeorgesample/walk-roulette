import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  angleDelta,
  bearing,
  type LngLat,
  loopBearing,
  nearPointsShare,
  offsetWaypoint,
  repeatedPath,
  turnsPerMile,
} from '../src/metrics.ts';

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

test('bearing and loopBearing measure cardinal directions accurately', () => {
  assert.ok(angleDelta(bearing(at(0, 0), at(0, 500)), 0) < 1);
  assert.ok(angleDelta(bearing(at(0, 0), at(500, 0)), 90) < 1);
  assert.ok(angleDelta(bearing(at(0, 0), at(0, -500)), 180) < 1);
  assert.ok(angleDelta(bearing(at(0, 0), at(-500, 0)), 270) < 1);

  const northLoop = [at(0, 0), at(200, 0), at(200, 600), at(-200, 600), at(-200, 0), at(0, 0)];
  assert.ok(angleDelta(loopBearing(northLoop), 0) < 10);
});

test('turnsPerMile distinguishes simple loops from meandering zigzags', () => {
  const simple = [at(0, 0), at(402, 0), at(402, 402), at(0, 402), at(0, 0)];
  const zigzag: LngLat[] = [at(0, 0)];
  for (let i = 0; i < 12; i++) {
    zigzag.push(at((i + 1) * 60, i % 2 === 0 ? 60 : 0));
  }
  zigzag.push(at(0, 0));
  assert.ok(turnsPerMile(zigzag) > turnsPerMile(simple) * 2);
});

test('nearPointsShare and offsetWaypoint work as expected', () => {
  const line = [at(0, 0), at(400, 0), at(400, 400)];
  assert.ok(nearPointsShare(line, [at(200, 20)], 100) > 0.15);
  assert.equal(nearPointsShare(line, [at(2000, 2000)], 100), 0);

  const left = offsetWaypoint(at(0, 0), at(0, 1000), 1, 0.3);
  const right = offsetWaypoint(at(0, 0), at(0, 1000), -1, 0.3);
  assert.ok(left[0] < 0 && right[0] > 0);
});
