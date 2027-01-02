import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import handler from '../netlify/functions/loops.ts';
import { DEFAULT_PREFS } from '../src/prefs.ts';

const feature = {
  geometry: { coordinates: [[-80.1234567, 40.1, 300], [-80.2, 40.2, 325]] },
  properties: {
    summary: { distance: 1600, ascent: 25 },
    extras: { waytypes: { values: [[0, 1, 3]] }, surface: { values: [[0, 1, 0]] }, steepness: { values: [[0, 1, 2]] } },
  },
};
const spin = { start: [-80, 40], distance: 1600, avoid: [{ center: [-80, 40.01], radius: 12 }] };
const post = (body: unknown) => handler(new Request('http://x/api/loops', { method: 'POST', body: JSON.stringify(body) }));
const mockOrs = (...replies: Response[]) =>
  mock.method(globalThis, 'fetch', async () => (replies.length > 1 ? replies.shift()! : replies[0].clone()));

afterEach(() => mock.restoreAll());

test('rejects malformed spins without spending quota', async () => {
  const ors = mockOrs(Response.json({ features: [feature] }));
  for (const bad of [
    null,
    {},
    { ...spin, start: [0, 91] },
    { ...spin, distance: 1e6 },
    { ...spin, avoid: [{ center: [0, 0], radius: 9999 }] },
    { ...spin, prefs: { ...DEFAULT_PREFS, incline: 'steep' } },
  ]) {
    assert.equal((await post(bad)).status, 400);
  }
  assert.equal(ors.mock.callCount(), 0);
});

test('returns the candidates that worked when some fail', async () => {
  mockOrs(new Response('', { status: 500 }), Response.json({ features: [feature] }));
  const candidates = await (await post(spin)).json();
  assert.ok(candidates.length >= 1);
  assert.deepEqual(candidates[0].line[0], [-80.12346, 40.1]);
  assert.equal(candidates[0].ascent, 25);
});

test('forwards profile, avoid_features, turn points, and retries if weightings get 400', async () => {
  const urls: string[] = [];
  const bodies: any[] = [];
  mock.method(globalThis, 'fetch', async (url: string | URL | Request, init?: RequestInit) => {
    urls.push(String(url));
    const parsed = JSON.parse(String(init?.body ?? '{}'));
    bodies.push(parsed);
    if (parsed.options?.profile_params) return new Response('unsupported weighting', { status: 400 });
    return Response.json({ features: [feature] });
  });

  const res = await post({
    ...spin,
    prefs: { ...DEFAULT_PREFS, setting: 'nature', stairs: 'avoid', turns: 'meandering' },
  });
  assert.equal(res.status, 200);
  assert.ok(urls.every((u) => u.includes('/foot-hiking/geojson')));
  assert.ok(bodies.some((b) => b.options?.profile_params?.weightings?.green === 0.8));
  assert.ok(bodies.every((b) => b.elevation === true && b.options?.avoid_features?.includes('steps')));
  assert.ok(bodies.every((b) => b.options?.round_trip?.points === 6));
  const candidates = await res.json();
  assert.equal(candidates.length, 6);
});

test('queries Overpass for pit stops and water features, attaching metadata', async () => {
  mock.method(globalThis, 'fetch', async (url: string | URL | Request) => {
    if (String(url).includes('overpass')) {
      return Response.json({
        elements: [{ lat: 40.004, lon: -80.0, tags: { name: 'Corner Espresso' } }],
      });
    }
    return Response.json({
      features: [
        {
          ...feature,
          geometry: { coordinates: [[-80, 40, 300], [-80, 40.004, 310], [-80, 40, 300]] },
        },
      ],
    });
  });

  const res = await post({
    ...spin,
    prefs: { ...DEFAULT_PREFS, pitStop: 'coffee', nearWater: true },
  });
  assert.equal(res.status, 200);
  const candidates = await res.json();
  assert.ok(candidates.some((c: any) => c.pitStop?.name === 'Corner Espresso' && c.pitStop?.kind === 'coffee'));
  assert.ok(candidates.every((c: any) => typeof c.waterShare === 'number' && c.waterShare > 0));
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
