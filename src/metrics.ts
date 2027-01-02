export type LngLat = [number, number];
// ORS describes a route as runs of line indexes that share a value.
export type Run = [from: number, to: number, value: number];
export type Circle = { center: LngLat; radius: number };

export const METERS_PER_MILE = 1609.344;
const EARTH_RADIUS_M = 6_371_000;
const SAMPLE_M = 10;
// Wide enough to count the two sidewalks of one street as the same path,
// narrow enough to keep a street and its back alley apart.
const SAME_PATH_M = 12;
// Neighbouring samples are always close together; only a return visit counts.
const MIN_GAP_M = 50;

const rad = (deg: number) => (deg * Math.PI) / 180;

export function meters([lng1, lat1]: LngLat, [lng2, lat2]: LngLat): number {
  const x = rad(lng2 - lng1) * Math.cos(rad((lat1 + lat2) / 2));
  return Math.hypot(x, rad(lat2 - lat1)) * EARTH_RADIUS_M;
}

export function lineLength(line: LngLat[]): number {
  return line.slice(1).reduce((sum, point, i) => sum + meters(line[i], point), 0);
}

function resample(line: LngLat[]): LngLat[] {
  return line.slice(1).flatMap((end, i) => {
    const start = line[i];
    const steps = Math.max(1, Math.round(meters(start, end) / SAMPLE_M));
    return Array.from({ length: steps }, (_, s): LngLat => [
      start[0] + ((end[0] - start[0]) * s) / steps,
      start[1] + ((end[1] - start[1]) * s) / steps,
    ]);
  });
}

// ponytail: O(n²) over samples, fine up to a few miles; use a grid index beyond that.
export function repeatedPath(line: LngLat[]): { share: number; sections: LngLat[][] } {
  const samples = resample(line);
  const traveled = [0];
  for (let i = 1; i < samples.length; i++) traveled[i] = traveled[i - 1] + meters(samples[i - 1], samples[i]);

  const isRepeat = samples.map((point, i) =>
    samples.some((earlier, j) => traveled[i] - traveled[j] > MIN_GAP_M && meters(earlier, point) < SAME_PATH_M),
  );

  const sections: LngLat[][] = [];
  let repeated = 0;
  for (let i = 1; i < samples.length; i++) {
    if (!isRepeat[i]) continue;
    if (!isRepeat[i - 1]) sections.push([samples[i - 1]]);
    sections.at(-1)!.push(samples[i]);
    repeated += traveled[i] - traveled[i - 1];
  }
  return { share: repeated / traveled.at(-1)!, sections };
}

export function sectionsOfType(line: LngLat[], wayTypes: Run[], type: number): LngLat[][] {
  return wayTypes.filter(([, , value]) => value === type).map(([from, to]) => line.slice(from, to + 1));
}

export function circleRing({ center: [lng, lat], radius }: Circle): LngLat[] {
  const dLat = ((radius / EARTH_RADIUS_M) * 180) / Math.PI;
  const dLng = dLat / Math.cos(rad(lat));
  return Array.from({ length: 13 }, (_, i): LngLat => {
    const angle = rad((i % 12) * 30);
    return [lng + dLng * Math.cos(angle), lat + dLat * Math.sin(angle)];
  });
}

const CELL_M = 12;
const cellOf = ([lng, lat]: LngLat, cosLat: number): [number, number] => [
  Math.floor((rad(lng) * cosLat * EARTH_RADIUS_M) / CELL_M),
  Math.floor((rad(lat) * EARTH_RADIUS_M) / CELL_M),
];

/** Share of `line` that runs within about a sidewalk's width of any of `others`. */
export function overlapShare(line: LngLat[], others: LngLat[][]): number {
  const cosLat = Math.cos(rad(line[0][1]));
  const visited = new Set<string>();
  for (const point of others.flatMap(resample)) {
    const [x, y] = cellOf(point, cosLat);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) visited.add(`${x + dx},${y + dy}`);
  }
  const samples = resample(line);
  return samples.filter((point) => visited.has(cellOf(point, cosLat).join())).length / samples.length;
}

/** Compass bearing in degrees [0, 360) where 0 = N, 90 = E, 180 = S, 270 = W. */
export function bearing([lng1, lat1]: LngLat, [lng2, lat2]: LngLat): number {
  const dx = (lng2 - lng1) * Math.cos(rad((lat1 + lat2) / 2));
  const dy = lat2 - lat1;
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
}

/** Smallest angular difference in degrees [0, 180] between two compass bearings. */
export function angleDelta(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

/** Overall compass direction of a loop, measured from its start to its average point. */
export function loopBearing(line: LngLat[]): number {
  const samples = resample(line);
  if (samples.length === 0) return 0;
  let sumLng = 0;
  let sumLat = 0;
  for (const [lng, lat] of samples) {
    sumLng += lng;
    sumLat += lat;
  }
  return bearing(line[0], [sumLng / samples.length, sumLat / samples.length]);
}

const TURN_STEP_M = 25;
const TURN_DEG = 45;

/** Approximate number of notable turns (>= 45°) per mile along the route. */
export function turnsPerMile(line: LngLat[]): number {
  const length = lineLength(line);
  if (length < TURN_STEP_M * 2) return 0;
  const spaced: LngLat[] = [line[0]];
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const seg = meters(line[i - 1], line[i]);
    acc += seg;
    if (acc >= TURN_STEP_M) {
      spaced.push(line[i]);
      acc = 0;
    }
  }
  if (spaced.length < 3) return 0;
  let turns = 0;
  for (let i = 1; i < spaced.length - 1; i++) {
    const prev = bearing(spaced[i - 1], spaced[i]);
    const next = bearing(spaced[i], spaced[i + 1]);
    if (angleDelta(prev, next) >= TURN_DEG) turns++;
  }
  return turns / (length / METERS_PER_MILE);
}

/** Share of `line` that passes within `withinMeters` of any point in `targets`. */
export function nearPointsShare(line: LngLat[], targets: LngLat[], withinMeters: number): number {
  if (targets.length === 0 || line.length < 2) return 0;
  const samples = resample(line);
  if (samples.length === 0) return 0;
  let near = 0;
  for (const point of samples) {
    if (targets.some((target) => meters(point, target) <= withinMeters)) near++;
  }
  return near / samples.length;
}

/** Waypoint offset perpendicularly from the midpoint between `from` and `to`, to form a loop rather than an out-and-back. */
export function offsetWaypoint(from: LngLat, to: LngLat, side: 1 | -1, fraction = 0.35): LngLat {
  const cosLat = Math.cos(rad((from[1] + to[1]) / 2)) || 1;
  const dx = (to[0] - from[0]) * cosLat;
  const dy = to[1] - from[1];
  const midLng = (from[0] + to[0]) / 2;
  const midLat = (from[1] + to[1]) / 2;
  return [
    Number((midLng + (-dy * side * fraction) / cosLat).toFixed(5)),
    Number((midLat + dx * side * fraction).toFixed(5)),
  ];
}
