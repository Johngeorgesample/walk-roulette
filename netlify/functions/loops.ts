import {
  type Circle,
  circleRing,
  type LngLat,
  meters,
  nearPointsShare,
  offsetWaypoint,
} from '../../src/metrics.ts';
import { DEFAULT_PREFS, isWalkPrefs, type PitStopKind, type WalkPrefs } from '../../src/prefs.ts';
import type { Candidate, PitStop } from '../../src/scoring.ts';
import { isLngLat } from '../../src/store.ts';

const ORS_BASE = 'https://api.heigit.org/openrouteservice/v2/directions';
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
// ORS overshoots by an amount that depends on the street layout, so one spin tries a spread of lengths.
const LENGTH_FACTORS = [0.4, 0.5, 0.6, 0.7, 0.85, 1];
const MAX_AVOID = 200;
const WATER_PROXIMITY_M = 140;

type Spin = { start: LngLat; distance: number; avoid: Circle[]; prefs?: WalkPrefs };

const isCircle = (value: any): value is Circle =>
  isLngLat(value?.center) && typeof value.radius === 'number' && value.radius > 0 && value.radius <= 500;

function isSpin(value: any): value is Spin {
  return (
    isLngLat(value?.start) &&
    typeof value.distance === 'number' &&
    value.distance >= 500 &&
    value.distance <= 10_000 &&
    Array.isArray(value.avoid) &&
    value.avoid.length <= MAX_AVOID &&
    value.avoid.every(isCircle) &&
    (value.prefs === undefined || isWalkPrefs(value.prefs))
  );
}

const round = (degrees: number) => Number(degrees.toFixed(5));

function profileFor(prefs: WalkPrefs): 'foot-walking' | 'foot-hiking' {
  return prefs.setting === 'nature' && !prefs.pavedOnly && !prefs.afterDark ? 'foot-hiking' : 'foot-walking';
}

function roundTripPoints(prefs: WalkPrefs): number {
  if (prefs.turns === 'simple') return 3;
  if (prefs.turns === 'meandering') return 6;
  return 4;
}

function baseOptions(avoid: Circle[], prefs: WalkPrefs, includeWeightings: boolean) {
  const options: Record<string, unknown> = {};
  if (avoid.length) {
    options.avoid_polygons = { type: 'MultiPolygon', coordinates: avoid.map((circle) => [circleRing(circle)]) };
  }
  if (prefs.stairs === 'avoid' || prefs.pavedOnly) {
    options.avoid_features = ['steps'];
  }
  if (includeWeightings) {
    const weightings: Record<string, number> = {};
    if (prefs.setting === 'nature' && !prefs.afterDark) weightings.green = 0.8;
    if (prefs.traffic === 'quiet' && !prefs.afterDark) weightings.quiet = 0.6;
    if (Object.keys(weightings).length) options.profile_params = { weightings };
  }
  return options;
}

function roundTripBody({ start, distance, avoid }: Spin, prefs: WalkPrefs, factor: number, includeWeightings: boolean) {
  return {
    coordinates: [start],
    instructions: false,
    elevation: true,
    extra_info: ['waytype', 'surface', 'steepness'],
    options: {
      ...baseOptions(avoid, prefs, includeWeightings),
      round_trip: {
        length: Math.round(distance * factor),
        points: roundTripPoints(prefs),
        seed: Math.floor(Math.random() * 1e6),
      },
    },
  };
}

function waypointLoopBody(
  { start, avoid }: Spin,
  prefs: WalkPrefs,
  target: LngLat,
  side: 1 | -1,
  includeWeightings: boolean,
) {
  const returnPoint = offsetWaypoint(start, target, side, 0.32);
  const options = baseOptions(avoid, prefs, includeWeightings);
  return {
    coordinates: [start, target, returnPoint, start],
    instructions: false,
    elevation: true,
    extra_info: ['waytype', 'surface', 'steepness'],
    ...(Object.keys(options).length ? { options } : {}),
  };
}

function ascentFromCoords(coords: number[][]): number {
  let gain = 0;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1][2];
    const curr = coords[i][2];
    if (typeof prev === 'number' && typeof curr === 'number' && curr > prev) gain += curr - prev;
  }
  return Math.round(gain);
}

function toCandidate(feature: any, pitStop?: PitStop): Candidate {
  const { extras = {}, summary } = feature.properties;
  const coords: number[][] = feature.geometry.coordinates;
  const ascent = typeof summary?.ascent === 'number' ? Math.round(summary.ascent) : ascentFromCoords(coords);
  return {
    line: coords.map(([lng, lat]) => [round(lng), round(lat)]),
    distance: summary.distance,
    wayTypes: (extras.waytypes ?? extras.waytype)?.values ?? [],
    surfaces: extras.surface?.values ?? [],
    steepness: extras.steepness?.values ?? [],
    ascent,
    ...(extras.green?.values ? { green: extras.green.values } : {}),
    ...(pitStop ? { pitStop } : {}),
  };
}

async function fetchOrs(
  profile: string,
  body: Record<string, unknown>,
  fallbackBody?: Record<string, unknown>,
  pitStop?: PitStop,
): Promise<Candidate | number> {
  const url = `${ORS_BASE}/${profile}/geojson`;
  const call = async (payload: Record<string, unknown>) =>
    fetch(url, {
      method: 'POST',
      headers: { Authorization: process.env.ORS_API_KEY ?? '', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    });

  try {
    let response = await call(body);
    if (response.status === 400 && fallbackBody) {
      response = await call(fallbackBody);
    }
    if (!response.ok) return response.status;
    const json = await response.json();
    const feature = json?.features?.[0];
    return feature ? toCandidate(feature, pitStop) : 404;
  } catch {
    return 502;
  }
}

const PIT_STOP_OVERPASS: Record<Exclude<PitStopKind, 'none'>, string> = {
  coffee: 'nwr["amenity"="cafe"]',
  park: 'nwr["leisure"~"^(park|garden)$"]',
  bakery: 'nwr["shop"~"^(bakery|pastry)$"]',
  viewpoint: 'nwr["tourism"="viewpoint"]',
};

const FALLBACK_NAME: Record<Exclude<PitStopKind, 'none'>, string> = {
  coffee: 'Local café',
  park: 'Neighborhood park',
  bakery: 'Local bakery',
  viewpoint: 'Scenic viewpoint',
};

async function queryOverpass(query: string, timeoutMs = 4500): Promise<any[]> {
  try {
    const response = await fetch(OVERPASS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return [];
    const json = await response.json();
    return Array.isArray(json?.elements) ? json.elements : [];
  } catch {
    return [];
  }
}

function elementPoint(el: any): LngLat | null {
  const lat = el?.lat ?? el?.center?.lat;
  const lon = el?.lon ?? el?.center?.lon;
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  return [round(lon), round(lat)];
}

function pickRandom<T>(items: T[], count: number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, count);
}

async function findPitStops(start: LngLat, distance: number, kind: Exclude<PitStopKind, 'none'>): Promise<PitStop[]> {
  const maxR = Math.round(Math.min(4500, Math.max(400, distance * 0.48)));
  const minR = Math.round(Math.max(120, distance * 0.18));
  const [lng, lat] = start;
  const selector = PIT_STOP_OVERPASS[kind];
  const query = `[out:json][timeout:4];(${selector}(around:${maxR},${lat},${lng}););out center 40;`;
  const elements = await queryOverpass(query);
  const stops: PitStop[] = [];
  for (const el of elements) {
    const point = elementPoint(el);
    if (!point) continue;
    const d = meters(start, point);
    if (d < minR || d > maxR) continue;
    const rawName = typeof el.tags?.name === 'string' ? el.tags.name.trim() : '';
    stops.push({ name: rawName || FALLBACK_NAME[kind], kind, point });
  }
  const named = stops.filter((s) => s.name !== FALLBACK_NAME[kind]);
  const pool = named.length >= 2 ? named : stops;
  return pickRandom(pool, 3);
}

async function findWaterPoints(start: LngLat, distance: number): Promise<LngLat[]> {
  const maxR = Math.round(Math.min(4500, Math.max(500, distance * 0.55)));
  const [lng, lat] = start;
  const query =
    `[out:json][timeout:4];(` +
    `nwr["natural"="water"](around:${maxR},${lat},${lng});` +
    `way["waterway"~"^(river|canal|stream)$"](around:${maxR},${lat},${lng});` +
    `);out center 40;`;
  const elements = await queryOverpass(query);
  const points: LngLat[] = [];
  for (const el of elements) {
    const point = elementPoint(el);
    if (point) points.push(point);
  }
  return points;
}

function failureStatus(statuses: number[]): number {
  if (statuses.includes(429)) return 429;
  return statuses.every((status) => status === 404) ? 404 : 502;
}

export default async function handler(request: Request): Promise<Response> {
  const spin: unknown = await request.json().catch(() => null);
  if (!isSpin(spin)) return Response.json({ error: 'Invalid spin' }, { status: 400 });

  const prefs = spin.prefs ?? DEFAULT_PREFS;
  const profile = profileFor(prefs);
  const hasWeightings =
    (prefs.setting === 'nature' && !prefs.afterDark) || (prefs.traffic === 'quiet' && !prefs.afterDark);

  const [pitStops, waterPoints] = await Promise.all([
    prefs.pitStop !== 'none' ? findPitStops(spin.start, spin.distance, prefs.pitStop) : Promise.resolve([]),
    prefs.nearWater ? findWaterPoints(spin.start, spin.distance) : Promise.resolve([]),
  ]);

  const tasks: Promise<Candidate | number>[] = [];

  for (let i = 0; i < pitStops.length; i++) {
    const stop = pitStops[i];
    const side: 1 | -1 = i % 2 === 0 ? 1 : -1;
    const body = waypointLoopBody(spin, prefs, stop.point, side, hasWeightings);
    const fallback = hasWeightings ? waypointLoopBody(spin, prefs, stop.point, side, false) : undefined;
    tasks.push(fetchOrs(profile, body, fallback, stop));
  }

  if (pitStops.length === 0 && waterPoints.length > 0) {
    const minR = Math.max(120, spin.distance * 0.18);
    const maxR = Math.min(4500, spin.distance * 0.48);
    const reachableWater = waterPoints.filter((pt) => {
      const d = meters(spin.start, pt);
      return d >= minR && d <= maxR;
    });
    for (const [i, pt] of pickRandom(reachableWater, 2).entries()) {
      const side: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const body = waypointLoopBody(spin, prefs, pt, side, hasWeightings);
      const fallback = hasWeightings ? waypointLoopBody(spin, prefs, pt, side, false) : undefined;
      tasks.push(fetchOrs(profile, body, fallback));
    }
  }

  const remaining = Math.max(0, LENGTH_FACTORS.length - tasks.length);
  const factors =
    remaining === LENGTH_FACTORS.length
      ? LENGTH_FACTORS
      : remaining === 0
        ? []
        : Array.from(
            { length: remaining },
            (_, i) => LENGTH_FACTORS[Math.round((i * (LENGTH_FACTORS.length - 1)) / Math.max(1, remaining - 1))],
          );
  for (const factor of factors) {
    const body = roundTripBody(spin, prefs, factor, hasWeightings);
    const fallback = hasWeightings ? roundTripBody(spin, prefs, factor, false) : undefined;
    tasks.push(fetchOrs(profile, body, fallback));
  }

  const results = await Promise.all(tasks);
  const candidates = results
    .filter((result): result is Candidate => typeof result !== 'number')
    .map((candidate) =>
      waterPoints.length ? { ...candidate, waterShare: nearPointsShare(candidate.line, waterPoints, WATER_PROXIMITY_M) } : candidate,
    );

  if (candidates.length) return Response.json(candidates);

  const statuses = results.filter((result): result is number => typeof result === 'number');
  // Status codes only: ORS error bodies can echo the start point.
  console.error('Every ORS request failed:', statuses.join(', '));
  return Response.json({ error: 'No loops' }, { status: failureStatus(statuses) });
}

export const config = {
  path: '/api/loops',
  method: 'POST',
  rateLimit: { windowLimit: 6, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
