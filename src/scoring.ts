import { type LngLat, METERS_PER_MILE, meters, overlapShare, repeatedPath, type Run } from './metrics.ts';

export type Candidate = { line: LngLat[]; distance: number; wayTypes: Run[]; surfaces: Run[] };

export type Loop = {
  line: LngLat[];
  distance: number;
  minutes: number;
  repeated: number;
  walked: number;
  majorRoad: number;
  connectorRoad: number;
  roughPath: number;
};

const MAJOR_ROAD = 1;
const CONNECTOR_ROAD = 2;
const PATH = 4;
const FOOTWAY = 7;
const UNKNOWN_SURFACE = 0;
// Unpaved, dirt, ground, sand, grass. Gravel is left out because it usually means a maintained trail.
const LOOSE_SURFACES = [2, 11, 12, 15, 17];

// Missing the time by 100% costs 3; the rest are costs for a loop made entirely of that thing.
const WEIGHTS = { time: 3, repeated: 1.5, walked: 1, majorRoad: 3, connectorRoad: 0.5 };
// Flat, because one short cut-through that isn't there ruins the whole loop.
// In a park every loop pays it, so trails still win there.
const ROUGH_PATH_COST = 1;

const valueAt = (runs: Run[], index: number) => runs.find(([from, to]) => index >= from && index < to)?.[2];

function shareWhere({ line }: Candidate, matches: (index: number) => boolean): number {
  let total = 0;
  let matched = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const length = meters(line[i], line[i + 1]);
    total += length;
    if (matches(i)) matched += length;
  }
  return total ? matched / total : 0;
}

// A footway with no surface listed is usually a sidewalk, so only a bare path counts as rough.
const isRough = (wayType?: number, surface?: number) =>
  (wayType === PATH && surface === UNKNOWN_SURFACE) ||
  ((wayType === PATH || wayType === FOOTWAY) && LOOSE_SURFACES.includes(surface!));

export const minutesFor = (distance: number, mph: number) => (distance / METERS_PER_MILE / mph) * 60;

export function measure(candidate: Candidate, mph: number, walkedLines: LngLat[][]): Loop {
  const { line, distance, wayTypes, surfaces } = candidate;
  const wayType = (type: number) => (i: number) => valueAt(wayTypes, i) === type;
  return {
    line,
    distance,
    minutes: minutesFor(distance, mph),
    repeated: repeatedPath(line).share,
    walked: overlapShare(line, walkedLines),
    majorRoad: shareWhere(candidate, wayType(MAJOR_ROAD)),
    connectorRoad: shareWhere(candidate, wayType(CONNECTOR_ROAD)),
    roughPath: shareWhere(candidate, (i) => isRough(valueAt(wayTypes, i), valueAt(surfaces, i))),
  };
}

export const timeMiss = (loop: Loop, targetMinutes: number) => Math.abs(loop.minutes - targetMinutes) / targetMinutes;

export function cost(loop: Loop, targetMinutes: number): number {
  const { time, ...shares } = WEIGHTS;
  const traits = Object.keys(shares) as (keyof typeof shares)[];
  const fixed = time * timeMiss(loop, targetMinutes) + (loop.roughPath > 0 ? ROUGH_PATH_COST : 0);
  return traits.reduce((sum, trait) => sum + shares[trait] * loop[trait], fixed);
}

export function pickBest(loops: Loop[], targetMinutes: number, previous?: Loop): Loop | undefined {
  const isPrevious = (loop: Loop) => JSON.stringify(loop.line) === JSON.stringify(previous?.line);
  return loops.filter((loop) => !isPrevious(loop)).sort((a, b) => cost(a, targetMinutes) - cost(b, targetMinutes))[0];
}
