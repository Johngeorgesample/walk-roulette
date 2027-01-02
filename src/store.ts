import { type Game, undoSpin } from './game.ts';
import type { Circle, LngLat } from './metrics.ts';
import { DEFAULT_PREFS, isWalkPrefs, type WalkPrefs } from './prefs.ts';

export type Walk = { id: string; walkedAt: string; targetMinutes: number; distance: number; minutes: number; line: LngLat[] };
export type Block = { id: string; name: string; radius: number; points: LngLat[] };
export type Data = { version: 1; mph: number; walks: Walk[]; blocks: Block[]; prefs: WalkPrefs };

export const MPH = { min: 1.5, max: 5, step: 0.25, default: 3 };
export const BLOCK_RADIUS = { street: 12, areaMin: 50, areaMax: 500 };

const DATA_KEY = 'walk-roulette';
const GAME_KEY = 'walk-roulette-game';

export const emptyData = (): Data => ({ version: 1, mph: MPH.default, walks: [], blocks: [], prefs: { ...DEFAULT_PREFS } });

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const within = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && value >= min && value <= max;

export const isLngLat = (value: unknown): value is LngLat =>
  Array.isArray(value) && value.length === 2 && within(value[0], -180, 180) && within(value[1], -90, 90);

const isWalk = (value: unknown): value is Walk =>
  isObject(value) &&
  typeof value.id === 'string' &&
  typeof value.walkedAt === 'string' &&
  !Number.isNaN(Date.parse(value.walkedAt)) &&
  [value.targetMinutes, value.distance, value.minutes].every((n) => within(n, 0, 1e6)) &&
  Array.isArray(value.line) &&
  value.line.length > 1 &&
  value.line.every(isLngLat);

const isBlock = (value: unknown): value is Block =>
  isObject(value) &&
  typeof value.id === 'string' &&
  typeof value.name === 'string' &&
  within(value.radius, 1, BLOCK_RADIUS.areaMax) &&
  Array.isArray(value.points) &&
  value.points.length > 0 &&
  value.points.every(isLngLat);

export function parseData(text: string): Data {
  const value: unknown = JSON.parse(text);
  const valid =
    isObject(value) &&
    value.version === 1 &&
    within(value.mph, MPH.min, MPH.max) &&
    Array.isArray(value.walks) &&
    value.walks.every(isWalk) &&
    Array.isArray(value.blocks) &&
    value.blocks.every(isBlock) &&
    (value.prefs === undefined || isWalkPrefs(value.prefs));
  if (!valid) throw new Error('Not a Walk Roulette export');
  return {
    version: 1,
    mph: value.mph as number,
    walks: value.walks as Walk[],
    blocks: value.blocks as Block[],
    prefs: value.prefs ? { ...(value.prefs as WalkPrefs) } : { ...DEFAULT_PREFS },
  };
}

function mergeById<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  const known = new Set(current.map(({ id }) => id));
  return [...current, ...incoming.filter(({ id }) => !known.has(id))];
}

export function mergeData(current: Data, incoming: Data): Data {
  return {
    version: 1,
    mph: incoming.mph,
    walks: mergeById(current.walks, incoming.walks).sort((a, b) => b.walkedAt.localeCompare(a.walkedAt)),
    blocks: mergeById(current.blocks, incoming.blocks),
    prefs: { ...incoming.prefs },
  };
}

export const blockCircles = (blocks: Block[]): Circle[] =>
  blocks.flatMap(({ points, radius }) => points.map((center) => ({ center, radius })));

export function loadData(storage: Storage): Data {
  const text = storage.getItem(DATA_KEY);
  if (!text) return emptyData();
  try {
    return parseData(text);
  } catch {
    // The next save overwrites the unreadable copy, so keep it somewhere recoverable.
    storage.setItem(`${DATA_KEY}-unreadable`, text);
    return emptyData();
  }
}

export const saveData = (storage: Storage, data: Data) => storage.setItem(DATA_KEY, JSON.stringify(data));

export function loadGame(storage: Storage): Game {
  try {
    return JSON.parse(storage.getItem(GAME_KEY) ?? '') as Game;
  } catch {
    return { phase: 'choose' };
  }
}

export const saveGame = (storage: Storage, game: Game) => storage.setItem(GAME_KEY, JSON.stringify(undoSpin(game)));
