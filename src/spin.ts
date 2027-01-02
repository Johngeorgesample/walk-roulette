import { type LngLat, meters, METERS_PER_MILE } from './metrics.ts';
import { type Candidate, type Loop, measure, pickBest } from './scoring.ts';
import { blockCircles, type Data } from './store.ts';

// ORS rejects avoid areas spread over more than 20 km.
const NEARBY_M = 9_000;

const MESSAGES: Record<number, string> = {
  404: 'No loop found from there. Try a different time or starting point.',
  429: 'Too many spins right now. Wait a minute, then try again.',
};

async function fetchCandidates(body: unknown): Promise<Candidate[]> {
  const response = await fetch('/api/loops', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => {
    throw new Error("Can't reach the route service. Check your signal and try again.");
  });
  if (!response.ok) throw new Error(MESSAGES[response.status] ?? "The route service isn't working right now. Try again later.");
  return response.json();
}

export async function findLoop(start: LngLat, targetMinutes: number, data: Data, previous?: Loop): Promise<Loop> {
  const candidates = await fetchCandidates({
    start,
    distance: (targetMinutes / 60) * data.mph * METERS_PER_MILE,
    avoid: blockCircles(data.blocks).filter(({ center }) => meters(center, start) < NEARBY_M),
    prefs: data.prefs,
  });
  const walked = data.walks.map(({ line }) => line);
  const loops = candidates.map((candidate) => measure(candidate, data.mph, walked));
  const best = pickBest(loops, targetMinutes, previous, data.prefs);
  if (!best) throw new Error(previous ? 'No different loop turned up. You still have your re-roll.' : MESSAGES[404]);
  return best;
}
