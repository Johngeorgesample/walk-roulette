import { type Circle, circleRing, type LngLat } from '../../src/metrics.ts';
import type { Candidate } from '../../src/scoring.ts';
import { isLngLat } from '../../src/store.ts';

const ORS_URL = 'https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson';
// ORS overshoots by an amount that depends on the street layout, so one spin tries a spread of lengths.
const LENGTH_FACTORS = [0.4, 0.5, 0.6, 0.7, 0.85, 1];
const MAX_AVOID = 200;

type Spin = { start: LngLat; distance: number; avoid: Circle[] };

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
    value.avoid.every(isCircle)
  );
}

function orsBody({ start, distance, avoid }: Spin, factor: number) {
  return {
    coordinates: [start],
    instructions: false,
    extra_info: ['waytype', 'surface'],
    options: {
      round_trip: { length: Math.round(distance * factor), points: 4, seed: Math.floor(Math.random() * 1e6) },
      ...(avoid.length && {
        avoid_polygons: { type: 'MultiPolygon', coordinates: avoid.map((circle) => [circleRing(circle)]) },
      }),
    },
  };
}

const round = (degrees: number) => Number(degrees.toFixed(5));

function toCandidate(feature: any): Candidate {
  const { extras = {}, summary } = feature.properties;
  return {
    line: feature.geometry.coordinates.map(([lng, lat]: number[]) => [round(lng), round(lat)]),
    distance: summary.distance,
    wayTypes: (extras.waytypes ?? extras.waytype)?.values ?? [],
    surfaces: extras.surface?.values ?? [],
  };
}

async function requestLoop(spin: Spin, factor: number): Promise<Candidate | number> {
  try {
    const response = await fetch(ORS_URL, {
      method: 'POST',
      headers: { Authorization: process.env.ORS_API_KEY ?? '', 'Content-Type': 'application/json' },
      body: JSON.stringify(orsBody(spin, factor)),
      signal: AbortSignal.timeout(20_000),
    });
    return response.ok ? toCandidate((await response.json()).features[0]) : response.status;
  } catch {
    return 502;
  }
}

function failureStatus(statuses: number[]): number {
  if (statuses.includes(429)) return 429;
  return statuses.every((status) => status === 404) ? 404 : 502;
}

export default async function handler(request: Request): Promise<Response> {
  const spin: unknown = await request.json().catch(() => null);
  if (!isSpin(spin)) return Response.json({ error: 'Invalid spin' }, { status: 400 });

  const results = await Promise.all(LENGTH_FACTORS.map((factor) => requestLoop(spin, factor)));
  const candidates = results.filter((result) => typeof result !== 'number');
  if (candidates.length) return Response.json(candidates);

  const statuses = results.filter((result) => typeof result === 'number');
  // Status codes only: ORS error bodies can echo the start point.
  console.error('Every ORS request failed:', statuses.join(', '));
  return Response.json({ error: 'No loops' }, { status: failureStatus(statuses) });
}

export const config = {
  path: '/api/loops',
  method: 'POST',
  rateLimit: { windowLimit: 6, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
