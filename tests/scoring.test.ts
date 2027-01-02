import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LngLat } from '../src/metrics.ts';
import { DEFAULT_PREFS, type WalkPrefs } from '../src/prefs.ts';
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
const winner = (a: Candidate, b: Candidate, walked: LngLat[][] = [], prefs: Partial<WalkPrefs> = {}) => {
  const fullPrefs: WalkPrefs = { ...DEFAULT_PREFS, ...prefs };
  const loops = [a, b].map((c) => measure(c, 3, walked));
  return loops.indexOf(pickBest(loops, 20, undefined, fullPrefs)!);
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

test('nature mode prefers trails and parks while urban mode prefers paved streets', () => {
  const trail = candidate({ wayTypes: [[0, 4, 4]], surfaces: [[0, 4, 11]] });
  const street = candidate({ wayTypes: [[0, 4, 3]], surfaces: [[0, 4, 3]] });
  assert.equal(winner(trail, street, [], { setting: 'nature' }), 0);
  assert.equal(winner(trail, street, [], { setting: 'urban' }), 1);
});

test('incline preference picks flat or hilly loops accordingly', () => {
  const flat = candidate({ ascent: 5, steepness: [[0, 4, 0]] });
  const hilly = candidate({ ascent: 95, steepness: [[0, 2, 4], [2, 4, -4]] });
  assert.equal(winner(flat, hilly, [], { incline: 'flat' }), 0);
  assert.equal(winner(flat, hilly, [], { incline: 'hilly' }), 1);
});

test('pavedOnly avoids gravel trails and stairs', () => {
  const gravel = candidate({ wayTypes: [[0, 4, 4]], surfaces: [[0, 4, 10]] });
  const paved = candidate({ wayTypes: [[0, 4, 3]], surfaces: [[0, 4, 3]] });
  assert.equal(winner(gravel, paved, [], { pavedOnly: true }), 1);
});

test('stairs preference avoids or seeks steps', () => {
  const withStairs = candidate({ wayTypes: [[0, 1, 8], [1, 4, 3]], surfaces: [[0, 4, 4]] });
  const noStairs = candidate({ wayTypes: [[0, 4, 3]], surfaces: [[0, 4, 3]] });
  assert.equal(winner(withStairs, noStairs, [], { stairs: 'avoid' }), 1);
  assert.equal(winner(withStairs, noStairs, [], { stairs: 'seek' }), 0);
});

test('afterDark prefers a lit main street over a dark park path', () => {
  const mainStreet = candidate({ wayTypes: [[0, 4, 1]], surfaces: [[0, 4, 3]] });
  const parkPath = candidate({ wayTypes: [[0, 4, 4]], surfaces: [[0, 4, 10]] });
  assert.equal(winner(mainStreet, parkPath, [], { afterDark: true }), 0);
});

test('novelty controls how strongly walked streets are penalized', () => {
  const walkedLine = block(SIDE);
  const alreadyWalked = candidate({ line: walkedLine, distance: SIDE * 4 });
  const brandNewSlightlyLong = candidate({ line: block(SIDE, 2000), distance: SIDE * 4 * 1.15 });
  assert.equal(winner(alreadyWalked, brandNewSlightlyLong, [walkedLine], { novelty: 'any' }), 0);
  assert.equal(winner(alreadyWalked, brandNewSlightlyLong, [walkedLine], { novelty: 'uncharted' }), 1);
});

test('direction nudge favors loops heading in the requested compass direction', () => {
  const north = candidate({ line: [[0, 0], [100 * M, 0], [100 * M, 700 * M], [-100 * M, 700 * M], [0, 0]] });
  const south = candidate({ line: [[0, 0], [100 * M, 0], [100 * M, -700 * M], [-100 * M, -700 * M], [0, 0]] });
  assert.equal(winner(north, south, [], { direction: 'N' }), 0);
  assert.equal(winner(north, south, [], { direction: 'S' }), 1);
});

test('turns preference distinguishes simple loops from meandering routes', () => {
  const simple = candidate({ line: block(SIDE) });
  const zigzagLine: LngLat[] = [[0, 0]];
  for (let i = 0; i < 12; i++) zigzagLine.push([((i + 1) * 60) * M, (i % 2 === 0 ? 60 : 0) * M]);
  zigzagLine.push([0, 0]);
  const meandering = candidate({ line: zigzagLine, wayTypes: [[0, zigzagLine.length - 1, 3]], surfaces: [[0, zigzagLine.length - 1, 3]] });
  assert.equal(winner(simple, meandering, [], { turns: 'simple' }), 0);
  assert.equal(winner(simple, meandering, [], { turns: 'meandering' }), 1);
});

test('loopStyle controls tolerance for backtracking', () => {
  const outAndBack: LngLat[] = [[0, 0], [SIDE * 2 * M, 0], [0, 0]];
  const lollipop = candidate({ line: outAndBack, distance: SIDE * 4, wayTypes: [[0, 2, 3]], surfaces: [[0, 2, 3]] });
  const slightlyOffTimeLoop = candidate({ line: block(SIDE), distance: SIDE * 4 * 1.15 });
  assert.equal(winner(lollipop, slightlyOffTimeLoop, [], { loopStyle: 'strict' }), 1);
  assert.equal(winner(lollipop, slightlyOffTimeLoop, [], { loopStyle: 'lollipop_ok' }), 0);
});

test('nearWater and pitStop preferences reward matching candidates', () => {
  const byWater = candidate({ waterShare: 0.6 });
  const dry = candidate({ waterShare: 0 });
  assert.equal(winner(byWater, dry, [], { nearWater: true }), 0);

  const withCoffee = candidate({ pitStop: { name: 'Roasters', kind: 'coffee', point: [0.001, 0.001] } });
  const plain = candidate();
  assert.equal(winner(withCoffee, plain, [], { pitStop: 'coffee' }), 0);
});
