import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_PREFS } from '../src/prefs.ts';
import { type Data, emptyData, loadData, mergeData, parseData, saveData, type Walk } from '../src/store.ts';
import { fakeStorage } from './fake-storage.ts';

const walk = (id: string, day: string): Walk => ({
  id, walkedAt: `2027-01-${day}T12:00:00.000Z`, targetMinutes: 20, distance: 1600, minutes: 20, line: [[-80, 40], [-80.01, 40]],
});
const data = (overrides: Partial<Data>): Data => ({ ...emptyData(), ...overrides });

test('saved walks survive a reload', () => {
  const storage = fakeStorage();
  const saved = data({ walks: [walk('a', '01')], mph: 2.5, prefs: { ...DEFAULT_PREFS, incline: 'hilly', nearWater: true } });
  saveData(storage, saved);
  assert.deepEqual(loadData(storage), saved);
});

test('older exports without prefs still import with default prefs', () => {
  const legacy = JSON.stringify({ version: 1, mph: 3, walks: [walk('a', '01')], blocks: [] });
  const parsed = parseData(legacy);
  assert.deepEqual(parsed.prefs, DEFAULT_PREFS);
});

test('unreadable data is set aside instead of being overwritten', () => {
  const storage = fakeStorage();
  storage.setItem('walk-roulette', '{broken');
  assert.deepEqual(loadData(storage), emptyData());
  saveData(storage, data({ mph: 4 }));
  assert.equal(storage.getItem('walk-roulette-unreadable'), '{broken');
});

test('import adds new walks, skips ones already here, and keeps newest first', () => {
  const merged = mergeData(data({ walks: [walk('a', '02')] }), data({ walks: [walk('b', '03'), walk('a', '02'), walk('c', '01')] }));
  assert.deepEqual(merged.walks.map(({ id }) => id), ['b', 'a', 'c']);
});

test('import rejects files that would break the app', () => {
  const broken = [
    '[]',
    '{"version":2}',
    JSON.stringify({ ...emptyData(), mph: 0 }),
    JSON.stringify({ ...emptyData(), walks: [{ ...walk('a', '01'), line: [[500, 40], [0, 0]] }] }),
    JSON.stringify({ ...emptyData(), blocks: [{ id: 'x', name: 'x', radius: 12, points: [] }] }),
    JSON.stringify({ ...emptyData(), prefs: { ...DEFAULT_PREFS, incline: 'vertical' } }),
  ];
  for (const text of broken) assert.throws(() => parseData(text), text);
});
