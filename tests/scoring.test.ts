import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LngLat } from '../src/metrics.ts';
import { type Candidate, measure, minutesFor, pickBest } from '../src/scoring.ts';

const M = 1 / 111_195;
const block = (side: number, y = 0): LngLat[] =>
  [[0, 0], [side, 0], [side, side], [0, side], [0, 0]].map(([x, dy]) => [x * M, (y + dy) * M]);

// Four 402 m sides take 20 minutes at 3 mph.
const SIDE = 402;
const candidate = (overrides: Partial<Candidate> = {}): Candidate => ({
  line: block(SIDE),
  distance: SIDE * 4,
  wayTypes: [[0, 4, 3]],
  surfaces: [[0, 4, 3]],
  ...overrides,
});
const winner = (a: Candidate, b: Candidate, walked: LngLat[][] = []) => {
  const loops = [a, b].map((c) => measure(c, 3, walked));
  return loops.indexOf(pickBest(loops, 20)!);
};

test('a mile at 3 mph takes 20 minutes, and longer at a slower pace', () => {
  assert.equal(Math.round(minutesFor(1609.344, 3)), 20);
  assert.equal(Math.round(minutesFor(1609.344, 2)), 30);
});

test('the loop closest to the target time wins when nothing else differs', () => {
  assert.equal(winner(candidate({ line: block(800), distance: 3200, wayTypes: [[0, 4, 3]] }), candidate()), 1);
});

test('busy roads lose to quiet streets', () => {
  assert.equal(winner(candidate({ wayTypes: [[0, 2, 1], [2, 4, 3]] }), candidate()), 1);
});

test('an out-and-back loses to a real loop of the same length', () => {
  const outAndBack: LngLat[] = [[0, 0], [SIDE * 2 * M, 0], [0, 0]];
  assert.equal(winner(candidate({ line: outAndBack, wayTypes: [[0, 2, 3]] }), candidate()), 1);
});

test('streets already walked lose to new ones', () => {
  assert.equal(winner(candidate(), candidate({ line: block(SIDE, 2000) }), [block(SIDE)]), 1);
});

test('a short unpaved cut-through loses to a loop that misses the time by a bit more', () => {
  const cutThrough = candidate({ line: [[0, 0], [70 * M, 0], ...block(SIDE).slice(1)], wayTypes: [[0, 5, 7]], surfaces: [[0, 1, 2], [1, 5, 3]] });
  assert.equal(winner(cutThrough, candidate({ distance: SIDE * 4 * 1.25 })), 1);
});

test('bare paths count as rough, but gravel trails and sidewalks with no surface listed do not', () => {
  const rough = (wayType: number, surface: number) =>
    measure(candidate({ wayTypes: [[0, 4, wayType]], surfaces: [[0, 4, surface]] }), 3, []).roughPath > 0;
  assert.ok(rough(4, 0));
  assert.ok(!rough(4, 10));
  assert.ok(!rough(7, 0));
});

test('a time near the target beats small flaws', () => {
  const tooLong = candidate({ line: block(SIDE * 2), distance: SIDE * 8 });
  const withShortBusyStretch = candidate({ line: [...block(SIDE).slice(0, 1), [40 * M, 0], ...block(SIDE).slice(1)], wayTypes: [[0, 1, 1], [1, 5, 3]] });
  assert.equal(winner(tooLong, withShortBusyStretch), 1);
});

test('a re-roll never hands back the same loop', () => {
  const same = measure(candidate(), 3, []);
  const worse = measure(candidate({ line: block(700), distance: 2800 }), 3, []);
  assert.equal(pickBest([same, worse], 20, same), worse);
  assert.equal(pickBest([same], 20, same), undefined);
});
