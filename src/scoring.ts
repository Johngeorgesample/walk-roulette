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
  sparsePath: number;
};

const MAJOR_ROAD = 1;
const CONNECTOR_ROAD = 2;
const PATH = 4;
const UNKNOWN_SURFACE = 0;

// Missing the time by 100% costs 3; the rest are costs for a loop made entirely of that thing.
// The sparse-path cost stays low because real park trails are often mapped without details too.
const WEIGHTS = { time: 3, repeated: 1.5, walked: 1, majorRoad: 3, connectorRoad: 0.5, sparsePath: 0.5 };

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
    sparsePath: shareWhere(candidate, (i) => wayType(PATH)(i) && valueAt(surfaces, i) === UNKNOWN_SURFACE),
  };
}

export const timeMiss = (loop: Loop, targetMinutes: number) => Math.abs(loop.minutes - targetMinutes) / targetMinutes;

export function cost(loop: Loop, targetMinutes: number): number {
  const { time, ...shares } = WEIGHTS;
  const traits = Object.keys(shares) as (keyof typeof shares)[];
  return traits.reduce((sum, trait) => sum + shares[trait] * loop[trait], time * timeMiss(loop, targetMinutes));
}

export function pickBest(loops: Loop[], targetMinutes: number, previous?: Loop): Loop | undefined {
  const isPrevious = (loop: Loop) => JSON.stringify(loop.line) === JSON.stringify(previous?.line);
  return loops.filter((loop) => !isPrevious(loop)).sort((a, b) => cost(a, targetMinutes) - cost(b, targetMinutes))[0];
}
