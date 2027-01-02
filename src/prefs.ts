import { METERS_PER_MILE } from './metrics.ts';

export const SETTING_OPTIONS = ['any', 'nature', 'urban'] as const;
export const INCLINE_OPTIONS = ['any', 'flat', 'hilly'] as const;
export const STAIRS_OPTIONS = ['any', 'avoid', 'seek'] as const;
export const TRAFFIC_OPTIONS = ['quiet', 'balanced', 'main_ok'] as const;
export const NOVELTY_OPTIONS = ['any', 'prefer_new', 'uncharted'] as const;
export const DIRECTION_OPTIONS = ['any', 'N', 'E', 'S', 'W'] as const;
export const TURNS_OPTIONS = ['any', 'simple', 'meandering'] as const;
export const LOOP_STYLE_OPTIONS = ['strict', 'balanced', 'lollipop_ok'] as const;
export const TARGET_UNIT_OPTIONS = ['minutes', 'miles', 'steps'] as const;
export const PIT_STOP_OPTIONS = ['none', 'coffee', 'park', 'bakery', 'viewpoint'] as const;

export type SettingPref = (typeof SETTING_OPTIONS)[number];
export type InclinePref = (typeof INCLINE_OPTIONS)[number];
export type StairsPref = (typeof STAIRS_OPTIONS)[number];
export type TrafficPref = (typeof TRAFFIC_OPTIONS)[number];
export type NoveltyPref = (typeof NOVELTY_OPTIONS)[number];
export type DirectionPref = (typeof DIRECTION_OPTIONS)[number];
export type TurnsPref = (typeof TURNS_OPTIONS)[number];
export type LoopStylePref = (typeof LOOP_STYLE_OPTIONS)[number];
export type TargetUnit = (typeof TARGET_UNIT_OPTIONS)[number];
export type PitStopKind = (typeof PIT_STOP_OPTIONS)[number];

export type WalkPrefs = {
  setting: SettingPref;
  incline: InclinePref;
  pavedOnly: boolean;
  stairs: StairsPref;
  traffic: TrafficPref;
  afterDark: boolean;
  novelty: NoveltyPref;
  direction: DirectionPref;
  turns: TurnsPref;
  loopStyle: LoopStylePref;
  targetUnit: TargetUnit;
  pitStop: PitStopKind;
  nearWater: boolean;
};

export const DEFAULT_PREFS: WalkPrefs = {
  setting: 'any',
  incline: 'any',
  pavedOnly: false,
  stairs: 'any',
  traffic: 'balanced',
  afterDark: false,
  novelty: 'prefer_new',
  direction: 'any',
  turns: 'any',
  loopStyle: 'balanced',
  targetUnit: 'minutes',
  pitStop: 'none',
  nearWater: false,
};

export const STEPS_PER_MILE = 2100;

export type TargetPreset = { value: number; seed: number; amount: string; unit: string; describe: string };

export const TARGET_PRESETS: Record<TargetUnit, TargetPreset[]> = {
  minutes: [
    { value: 20, seed: 20, amount: '20', unit: 'min', describe: '20 min' },
    { value: 40, seed: 40, amount: '40', unit: 'min', describe: '40 min' },
    { value: 60, seed: 60, amount: '60', unit: 'min', describe: '60 min' },
  ],
  miles: [
    { value: 1, seed: 20, amount: '1', unit: 'mi', describe: '1 mile' },
    { value: 2, seed: 40, amount: '2', unit: 'mi', describe: '2 miles' },
    { value: 3, seed: 60, amount: '3', unit: 'mi', describe: '3 miles' },
  ],
  steps: [
    { value: 2000, seed: 20, amount: '2k', unit: 'steps', describe: '2,000 steps' },
    { value: 5000, seed: 40, amount: '5k', unit: 'steps', describe: '5,000 steps' },
    { value: 8000, seed: 60, amount: '8k', unit: 'steps', describe: '8,000 steps' },
  ],
};

export const targetToMeters = (value: number, unit: TargetUnit, mph: number): number => {
  if (unit === 'miles') return value * METERS_PER_MILE;
  if (unit === 'steps') return (value / STEPS_PER_MILE) * METERS_PER_MILE;
  return (value / 60) * mph * METERS_PER_MILE;
};

export const targetToMinutes = (value: number, unit: TargetUnit, mph: number): number =>
  (targetToMeters(value, unit, mph) / METERS_PER_MILE / mph) * 60;

export const stepsForMeters = (distanceMeters: number): number =>
  Math.round((distanceMeters / METERS_PER_MILE) * STEPS_PER_MILE);

const oneOf = <T extends string>(options: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (options as readonly string[]).includes(value);

export function isWalkPrefs(value: unknown): value is WalkPrefs {
  if (typeof value !== 'object' || value === null) return false;
  const p = value as Record<string, unknown>;
  return (
    oneOf(SETTING_OPTIONS, p.setting) &&
    oneOf(INCLINE_OPTIONS, p.incline) &&
    typeof p.pavedOnly === 'boolean' &&
    oneOf(STAIRS_OPTIONS, p.stairs) &&
    oneOf(TRAFFIC_OPTIONS, p.traffic) &&
    typeof p.afterDark === 'boolean' &&
    oneOf(NOVELTY_OPTIONS, p.novelty) &&
    oneOf(DIRECTION_OPTIONS, p.direction) &&
    oneOf(TURNS_OPTIONS, p.turns) &&
    oneOf(LOOP_STYLE_OPTIONS, p.loopStyle) &&
    oneOf(TARGET_UNIT_OPTIONS, p.targetUnit) &&
    oneOf(PIT_STOP_OPTIONS, p.pitStop) &&
    typeof p.nearWater === 'boolean'
  );
}

const NON_UNIT_KEYS = (Object.keys(DEFAULT_PREFS) as (keyof WalkPrefs)[]).filter((k) => k !== 'targetUnit');

export function activePrefCount(prefs: WalkPrefs): number {
  return NON_UNIT_KEYS.filter((key) => prefs[key] !== DEFAULT_PREFS[key]).length;
}

export const PIT_STOP_LABEL: Record<Exclude<PitStopKind, 'none'>, string> = {
  coffee: 'Coffee shop',
  park: 'Park',
  bakery: 'Bakery',
  viewpoint: 'Viewpoint',
};
