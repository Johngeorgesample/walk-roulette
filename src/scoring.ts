import {
  angleDelta,
  type LngLat,
  loopBearing,
  METERS_PER_MILE,
  meters,
  overlapShare,
  repeatedPath,
  type Run,
  turnsPerMile,
} from './metrics.ts';
import { DEFAULT_PREFS, type DirectionPref, type PitStopKind, type WalkPrefs } from './prefs.ts';

export type PitStop = { name: string; kind: Exclude<PitStopKind, 'none'>; point: LngLat };

export type Candidate = {
  line: LngLat[];
  distance: number;
  wayTypes: Run[];
  surfaces: Run[];
  steepness?: Run[];
  ascent?: number;
  green?: Run[];
  waterShare?: number;
  pitStop?: PitStop;
};

export type Loop = {
  line: LngLat[];
  distance: number;
  minutes: number;
  repeated: number;
  walked: number;
  majorRoad: number;
  connectorRoad: number;
  roughPath: number;
  natureShare: number;
  unpavedShare: number;
  stepsShare: number;
  ascent: number;
  steepShare: number;
  bearing: number;
  turnsPerMile: number;
  waterShare: number;
  pitStop?: PitStop;
};

const MAJOR_ROAD = 1;
const CONNECTOR_ROAD = 2;
const PATH = 4;
const TRACK = 5;
const FOOTWAY = 7;
const STEPS = 8;
const UNKNOWN_SURFACE = 0;
// Unpaved, dirt, ground, sand, grass. Gravel is left out of roughPath because it usually means a maintained trail.
const LOOSE_SURFACES = [2, 11, 12, 15, 17];
// All non-smooth surfaces for stroller/paved-only filtering (adds cobblestone, gravel, ice, woodchips, grass pavers).
const NON_PAVED_SURFACES = [2, 5, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18];
const GRAVEL_SURFACES = [8, 9, 10];

const TIME_WEIGHT = 3;
// Flat, because one short cut-through that isn't there ruins the whole loop.
// In a park every loop pays it, so trails still win there.
const ROUGH_PATH_COST = 1;

const DIRECTION_BEARINGS: Record<Exclude<DirectionPref, 'any'>, number> = { N: 0, E: 90, S: 180, W: 270 };

const valueAt = (runs: Run[] | undefined, index: number) =>
  runs?.find(([from, to]) => index >= from && index < to)?.[2];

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

function weightedAverage({ line }: Candidate, value: (index: number) => number): number {
  let total = 0;
  let sum = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const length = meters(line[i], line[i + 1]);
    total += length;
    sum += length * value(i);
  }
  return total ? sum / total : 0;
}

// A footway with no surface listed is usually a sidewalk, so only a bare path counts as rough.
const isRough = (wayType?: number, surface?: number) =>
  (wayType === PATH && surface === UNKNOWN_SURFACE) ||
  ((wayType === PATH || wayType === FOOTWAY) && LOOSE_SURFACES.includes(surface!));

const isUnpaved = (wayType?: number, surface?: number) =>
  NON_PAVED_SURFACES.includes(surface!) || ((wayType === PATH || wayType === TRACK) && surface === UNKNOWN_SURFACE);

const isNatureSegment = (wayType?: number, surface?: number) =>
  wayType === PATH ||
  wayType === TRACK ||
  LOOSE_SURFACES.includes(surface!) ||
  (wayType === FOOTWAY && GRAVEL_SURFACES.includes(surface!));

export const minutesFor = (distance: number, mph: number) => (distance / METERS_PER_MILE / mph) * 60;

export function measure(candidate: Candidate, mph: number, walkedLines: LngLat[][]): Loop {
  const { line, distance, wayTypes, surfaces, steepness, green } = candidate;
  const wayType = (type: number) => (i: number) => valueAt(wayTypes, i) === type;
  const trailShare = shareWhere(candidate, (i) => isNatureSegment(valueAt(wayTypes, i), valueAt(surfaces, i)));
  const greenShare = green?.length ? weightedAverage(candidate, (i) => Math.min(1, (valueAt(green, i) ?? 0) / 10)) : 0;

  return {
    line,
    distance,
    minutes: minutesFor(distance, mph),
    repeated: repeatedPath(line).share,
    walked: overlapShare(line, walkedLines),
    majorRoad: shareWhere(candidate, wayType(MAJOR_ROAD)),
    connectorRoad: shareWhere(candidate, wayType(CONNECTOR_ROAD)),
    roughPath: shareWhere(candidate, (i) => isRough(valueAt(wayTypes, i), valueAt(surfaces, i))),
    natureShare: Math.max(trailShare, greenShare),
    unpavedShare: shareWhere(candidate, (i) => isUnpaved(valueAt(wayTypes, i), valueAt(surfaces, i))),
    stepsShare: shareWhere(candidate, wayType(STEPS)),
    ascent: Math.max(0, candidate.ascent ?? 0),
    steepShare: steepness?.length ? shareWhere(candidate, (i) => Math.abs(valueAt(steepness, i) ?? 0) >= 3) : 0,
    bearing: loopBearing(line),
    turnsPerMile: turnsPerMile(line),
    waterShare: Math.max(0, Math.min(1, candidate.waterShare ?? 0)),
    ...(candidate.pitStop ? { pitStop: candidate.pitStop } : {}),
  };
}

export const timeMiss = (loop: Loop, targetMinutes: number) => Math.abs(loop.minutes - targetMinutes) / targetMinutes;

const REPEATED_WEIGHT = { strict: 3, balanced: 1.5, lollipop_ok: 0.25 } as const;
const WALKED_WEIGHT = { any: 0, prefer_new: 1, uncharted: 3.5 } as const;
const TRAFFIC_WEIGHTS = {
  quiet: { major: 4.5, connector: 1.5 },
  balanced: { major: 3, connector: 0.5 },
  main_ok: { major: 0.6, connector: 0.1 },
} as const;

export function cost(loop: Loop, targetMinutes: number, prefs: WalkPrefs = DEFAULT_PREFS): number {
  let total = TIME_WEIGHT * timeMiss(loop, targetMinutes);
  total += REPEATED_WEIGHT[prefs.loopStyle] * loop.repeated;
  total += WALKED_WEIGHT[prefs.novelty] * loop.walked;

  const traffic = TRAFFIC_WEIGHTS[prefs.traffic];
  const majorWeight = prefs.afterDark ? Math.min(traffic.major, 0.5) : traffic.major;
  const connectorWeight = prefs.afterDark ? Math.min(traffic.connector, 0.1) : traffic.connector;
  total += majorWeight * loop.majorRoad + connectorWeight * loop.connectorRoad;

  if (prefs.afterDark) {
    total += (loop.roughPath > 0 ? 2.5 : 0) + 2.0 * loop.natureShare + 1.5 * loop.unpavedShare;
  } else if (prefs.setting === 'nature') {
    total -= 1.8 * loop.natureShare;
  } else if (prefs.setting === 'urban') {
    total += (loop.roughPath > 0 ? 1.5 : 0) + 1.5 * loop.natureShare + 1.0 * loop.unpavedShare;
  } else {
    total += loop.roughPath > 0 ? ROUGH_PATH_COST : 0;
  }

  if (prefs.pavedOnly) {
    total += 3.5 * loop.unpavedShare + (loop.roughPath > 0 ? 1.5 : 0) + (loop.stepsShare > 0 ? 3.0 : 0);
  }

  if (prefs.stairs === 'avoid') {
    total += (loop.stepsShare > 0 ? 2.5 : 0) + 4.0 * loop.stepsShare;
  } else if (prefs.stairs === 'seek' && !prefs.pavedOnly) {
    total -= 1.5 * Math.min(1, loop.stepsShare * 10);
  }

  if (prefs.incline !== 'any') {
    const miles = loop.distance / METERS_PER_MILE;
    const ascentPerMile = miles > 0 ? loop.ascent / miles : 0;
    if (prefs.incline === 'flat') {
      total += 1.6 * Math.min(2, ascentPerMile / 45) + 1.5 * loop.steepShare;
    } else {
      total -= 1.6 * Math.min(1.5, ascentPerMile / 60) + 0.8 * loop.steepShare;
    }
  }

  if (prefs.direction !== 'any') {
    const diff = angleDelta(loop.bearing, DIRECTION_BEARINGS[prefs.direction]);
    total += 1.8 * (diff / 180);
  }

  if (prefs.turns === 'simple') {
    total += 0.9 * Math.min(2, Math.max(0, loop.turnsPerMile - 4) / 10);
  } else if (prefs.turns === 'meandering') {
    total -= 0.9 * Math.min(1.5, loop.turnsPerMile / 14);
  }

  if (prefs.nearWater) {
    total -= 1.8 * loop.waterShare;
  }

  if (prefs.pitStop !== 'none' && loop.pitStop) {
    total -= 2.0;
  }

  return total;
}

export function pickBest(
  loops: Loop[],
  targetMinutes: number,
  previous?: Loop,
  prefs: WalkPrefs = DEFAULT_PREFS,
): Loop | undefined {
  const isPrevious = (loop: Loop) => JSON.stringify(loop.line) === JSON.stringify(previous?.line);
  return loops
    .filter((loop) => !isPrevious(loop))
    .sort((a, b) => cost(a, targetMinutes, prefs) - cost(b, targetMinutes, prefs))[0];
}
