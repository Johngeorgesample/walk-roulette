import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { lineLength, type LngLat, repeatedPath, sectionsOfType } from '../src/metrics.ts';

const ORS_URL = process.env.ORS_URL ?? 'https://api.heigit.org/openrouteservice';
const MINUTES = [20, 40, 60];
const SEEDS = [1, 2, 3, 4, 5];
const POINTS = 4;
// ORS overshoots the requested length, so asking for less can land closer to the target.
const LENGTH_FACTOR = Number(process.env.LENGTH_FACTOR ?? 1);
const METERS_PER_MINUTE = (3 * 1609.344) / 60;
// The free plan allows 40 requests a minute.
const REQUEST_GAP_MS = 1600;
// ORS way types: 1 = primary/trunk/motorway, 2 = secondary/tertiary/unclassified.
const MAJOR_ROAD = 1;
const CONNECTOR_ROAD = 2;

type Spin = { place: string; start: LngLat; minutes: number; seed: number };

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} in .env (see .env.example)`);
  return value;
}

function startPoint(name: string): LngLat {
  const [lat, lng] = required(name).split(',').map(Number);
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) throw new Error(`${name} must be "lat,lng"`);
  return [lng, lat];
}

async function requestLoop({ start, minutes, seed }: Spin) {
  const response = await fetch(`${ORS_URL}/v2/directions/foot-walking/geojson`, {
    method: 'POST',
    headers: { Authorization: required('ORS_API_KEY'), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      coordinates: [start],
      instructions: false,
      extra_info: ['waytype'],
      options: { round_trip: { length: Math.round(minutes * METERS_PER_MINUTE * LENGTH_FACTOR), points: POINTS, seed } },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`ORS ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return (await response.json()).features[0];
}

function measure(feature: any) {
  const line: LngLat[] = feature.geometry.coordinates.map(([lng, lat]: number[]) => [lng, lat]);
  // The docs name this key both ways.
  const extras = feature.properties.extras ?? {};
  const wayTypes = (extras.waytypes ?? extras.waytype)?.values;
  const major = wayTypes && sectionsOfType(line, wayTypes, MAJOR_ROAD);
  const connector = wayTypes && sectionsOfType(line, wayTypes, CONNECTOR_ROAD);
  const total = (sections?: LngLat[][]) => sections?.reduce((sum, s) => sum + lineLength(s), 0) ?? null;
  const distance: number = feature.properties.summary.distance;
  const repeated = repeatedPath(line);
  return {
    line, distance, repeated, major, connector,
    estimatedMinutes: distance / METERS_PER_MINUTE,
    majorMeters: total(major),
    connectorMeters: total(connector),
  };
}

async function generate(spin: Spin) {
  try {
    return { ...spin, ...measure(await requestLoop(spin)) };
  } catch (error) {
    if (/ORS 40[13]/.test(String(error))) throw error;
    return { ...spin, error: String(error) };
  }
}

const miles = (m: number | null) => (m === null ? 'no data' : (m / 1609.344).toFixed(2));

function summaryRow(loop: any) {
  const { place, minutes, seed, error } = loop;
  if (error) return { place, minutes, seed, error };
  return {
    place, minutes, seed,
    miles: miles(loop.distance),
    'est. min': Math.round(loop.estimatedMinutes),
    'repeated %': Math.round(loop.repeated.share * 100),
    'major road mi': miles(loop.majorMeters),
    'connector mi': miles(loop.connectorMeters),
  };
}

const places = Object.entries({ Suburb: 'LOC_SUBURB', City: 'LOC_CITY', Park: 'LOC_PARK' })
  .map(([place, variable]) => ({ place, start: startPoint(variable) }));
const spins = places.flatMap((p) => MINUTES.flatMap((minutes) => SEEDS.map((seed) => ({ ...p, minutes, seed }))));

const loops: any[] = await Promise.all(spins.map(async (spin, i) => {
  await sleep(i * REQUEST_GAP_MS);
  return generate(spin);
}));

console.table(loops.map(summaryRow));
const output = LENGTH_FACTOR === 1 ? 'out/loops' : `out/loops-${LENGTH_FACTOR}`;
const template = await readFile(new URL('./map.html', import.meta.url), 'utf8');
await mkdir('out', { recursive: true });
await writeFile(`${output}.json`, JSON.stringify(loops));
await writeFile(`${output}.html`, template.replace('/*LOOPS*/[]', () => JSON.stringify(loops).replaceAll('<', '\\u003c')));
console.log(`Map: open ${output}.html`);
