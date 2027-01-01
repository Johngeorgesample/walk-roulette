import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import handler from '../netlify/functions/loops.ts';

const feature = {
  geometry: { coordinates: [[-80.1234567, 40.1, 300], [-80.2, 40.2, 301]] },
  properties: { summary: { distance: 1600 }, extras: { waytypes: { values: [[0, 1, 3]] }, surface: { values: [[0, 1, 0]] } } },
};
const spin = { start: [-80, 40], distance: 1600, avoid: [{ center: [-80, 40.01], radius: 12 }] };
const post = (body: unknown) => handler(new Request('http://x/api/loops', { method: 'POST', body: JSON.stringify(body) }));
const mockOrs = (...replies: Response[]) =>
  mock.method(globalThis, 'fetch', async () => (replies.length > 1 ? replies.shift()! : replies[0].clone()));

afterEach(() => mock.restoreAll());

test('rejects malformed spins without spending quota', async () => {
  const ors = mockOrs(Response.json({ features: [feature] }));
  for (const bad of [null, {}, { ...spin, start: [0, 91] }, { ...spin, distance: 1e6 }, { ...spin, avoid: [{ center: [0, 0], radius: 9999 }] }]) {
    assert.equal((await post(bad)).status, 400);
  }
  assert.equal(ors.mock.callCount(), 0);
});

test('returns the candidates that worked when some fail', async () => {
  mockOrs(new Response('', { status: 500 }), Response.json({ features: [feature] }));
  const candidates = await (await post(spin)).json();
  assert.ok(candidates.length >= 1);
  assert.deepEqual(candidates[0].line[0], [-80.12346, 40.1]);
});

test('tells "no route" apart from "rate limited", and never logs the location', async () => {
  const log = mock.method(console, 'error', () => {});
  mockOrs(new Response('no route near 40,-80', { status: 404 }));
  assert.equal((await post(spin)).status, 404);
  mock.restoreAll();
  const log2 = mock.method(console, 'error', () => {});
  mockOrs(new Response('', { status: 429 }));
  assert.equal((await post(spin)).status, 429);
  const logged = JSON.stringify([...log.mock.calls, ...log2.mock.calls].map((c) => c.arguments));
  assert.doesNotMatch(logged, /40,|-80/);
});
