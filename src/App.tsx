import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { BlockPanel, type Draft } from './BlockPanel.tsx';
import { type Found, play } from './game.ts';
import { LoopMap } from './LoopMap.tsx';
import { type Live, locate, useLivePosition } from './location.ts';
import { Menu } from './Menu.tsx';
import { type LngLat, METERS_PER_MILE } from './metrics.ts';
import {
  activePrefCount,
  PIT_STOP_LABEL,
  stepsForMeters,
  TARGET_PRESETS,
  type TargetUnit,
  targetToMinutes,
  type WalkPrefs,
} from './prefs.ts';
import { type Loop, timeMiss } from './scoring.ts';
import { Scribble, Shuffle } from './Scribble.tsx';
import { findLoop } from './spin.ts';
import { BLOCK_RADIUS, blockCircles, type Data, loadData, loadGame, saveData, saveGame } from './store.ts';

const MIN_SPIN_MS = 1800;
const CLOSE_ENOUGH = 0.2;
const WORTH_MENTIONING_MI = 0.05;
const STORAGE_FULL = "Couldn't save: this phone's storage for the app is full. Export your walks, then try again.";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const inMiles = (meters: number) => meters / METERS_PER_MILE;
const inFeet = (meters: number) => Math.round(meters * 3.28084);

const HEADING: Record<TargetUnit, string> = {
  minutes: 'How long have you got?',
  miles: 'How far do you want to go?',
  steps: 'How many steps?',
};

const LIVE_STATUS: Record<Live['status'], string> = {
  finding: 'Finding you…',
  live: 'The blue dot is you.',
  lost: 'Location signal lost. Your route is still here.',
  denied: 'Location is off, so you won’t see yourself on the map. The route still works.',
};

function roadNotes(loop: Loop, prefs: WalkPrefs): string[] {
  const stretch = (share: number) => inMiles(share * loop.distance);
  const notes: [number, (mi: string) => string][] = [
    [stretch(loop.majorRoad), (mi) => `About ${mi} mi on main roads.`],
    [stretch(loop.connectorRoad), (mi) => `About ${mi} mi on through roads.`],
  ];
  const out = notes.filter(([mi]) => mi >= WORTH_MENTIONING_MI).map(([mi, describe]) => describe(mi.toFixed(1)));
  if (loop.stepsShare > 0) out.push('Includes stairs.');
  if (loop.roughPath > 0) out.push('Uses an unpaved or barely mapped path. It may not be there.');
  if (prefs.nearWater && loop.waterShare >= 0.05) out.push('Passes near water.');
  if (prefs.pitStop !== 'none' && !loop.pitStop) {
    out.push(`No ${PIT_STOP_LABEL[prefs.pitStop].toLowerCase()} turned up nearby, so this is a regular loop.`);
  }
  return out;
}

const LoopFacts = ({ loop, showSteps }: { loop: Loop; showSteps: boolean }) => (
  <p className="facts">
    <strong>{Math.round(loop.minutes)} min</strong>
    <span>{inMiles(loop.distance).toFixed(1)} miles</span>
    {loop.ascent >= 10 && <span>↑ {inFeet(loop.ascent)} ft</span>}
    {showSteps && <span>~{(stepsForMeters(loop.distance) / 1000).toFixed(1)}k steps</span>}
  </p>
);

type ResultProps = {
  found: Found;
  final: boolean;
  prefs: WalkPrefs;
  onAccept: () => void;
  onReroll: () => void;
  onCancel: () => void;
};

function Result({ found: { loop, targetMinutes, targetLabel }, final, prefs, onAccept, onReroll, onCancel }: ResultProps) {
  const targetText = targetLabel ?? `${Math.round(targetMinutes)} min`;
  return (
    <>
      {timeMiss(loop, targetMinutes) > CLOSE_ENOUGH && <p className="notice">Closest I could find to {targetText}</p>}
      <LoopFacts loop={loop} showSteps={prefs.targetUnit === 'steps'} />
      {loop.pitStop && (
        <p className="pit-stop-note">
          ★ Pit stop: <strong>{loop.pitStop.name}</strong> ({PIT_STOP_LABEL[loop.pitStop.kind]})
        </p>
      )}
      <p className="small">{roadNotes(loop, prefs).join(' ')} Sidewalks and crossings aren't checked.</p>
      <button className="primary big" onClick={onAccept}>Walk this loop</button>
      {final ? <p className="small">That was your re-roll. This one's final.</p> : <button onClick={onReroll}>Use my one re-roll</button>}
      <button onClick={onCancel}>Cancel walk</button>
    </>
  );
}

function QuickVibes({
  prefs,
  onChange,
  onMore,
}: {
  prefs: WalkPrefs;
  onChange: (patch: Partial<WalkPrefs>) => void;
  onMore: () => void;
}) {
  const totalActive = activePrefCount(prefs);
  return (
    <div className="chips" role="group" aria-label="Quick walk vibes">
      <button
        type="button"
        aria-pressed={prefs.setting === 'nature'}
        onClick={() => onChange({ setting: prefs.setting === 'nature' ? 'any' : 'nature' })}
      >
        Green
      </button>
      <button
        type="button"
        aria-pressed={prefs.setting === 'urban'}
        onClick={() => onChange({ setting: prefs.setting === 'urban' ? 'any' : 'urban' })}
      >
        Urban
      </button>
      <button
        type="button"
        aria-pressed={prefs.incline === 'flat'}
        onClick={() => onChange({ incline: prefs.incline === 'flat' ? 'any' : 'flat' })}
      >
        Flat
      </button>
      <button
        type="button"
        aria-pressed={prefs.incline === 'hilly'}
        onClick={() => onChange({ incline: prefs.incline === 'hilly' ? 'any' : 'hilly' })}
      >
        Hilly
      </button>
      <button
        type="button"
        aria-pressed={prefs.afterDark}
        onClick={() => onChange({ afterDark: !prefs.afterDark })}
      >
        After dark
      </button>
      <button
        type="button"
        aria-pressed={prefs.novelty === 'uncharted'}
        onClick={() => onChange({ novelty: prefs.novelty === 'uncharted' ? 'prefer_new' : 'uncharted' })}
      >
        New streets
      </button>
      <button
        type="button"
        aria-pressed={prefs.nearWater}
        onClick={() => onChange({ nearWater: !prefs.nearWater })}
      >
        Near water
      </button>
      <button
        type="button"
        aria-pressed={prefs.pitStop === 'coffee'}
        onClick={() => onChange({ pitStop: prefs.pitStop === 'coffee' ? 'none' : 'coffee' })}
      >
        Coffee stop
      </button>
      <button type="button" onClick={onMore}>
        {totalActive > 0 ? `More (${totalActive})` : 'More…'}
      </button>
    </div>
  );
}

export function App() {
  const [data, setData] = useState(() => loadData(localStorage));
  const [game, dispatch] = useReducer(play, null, () => loadGame(localStorage));
  const [targetIndex, setTargetIndex] = useState(0);
  const [usePin, setUsePin] = useState(false);
  const [pin, setPin] = useState<LngLat | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [follow, setFollow] = useState(false);
  const [notice, setNotice] = useState('');
  const [locating, setLocating] = useState(false);
  const menu = useRef<HTMLDialogElement>(null);
  const live = useLivePosition(game.phase === 'walking');

  const presets = TARGET_PRESETS[data.prefs.targetUnit];
  const preset = presets[targetIndex] ?? presets[0];

  const found = game.phase === 'result' || game.phase === 'walking' ? game.found : null;
  const blocked = useMemo(
    () => blockCircles([...data.blocks, ...(draft ? [{ id: '', name: '', ...draft }] : [])]),
    [data.blocks, draft],
  );

  useEffect(() => {
    try {
      saveGame(localStorage, game);
    } catch {
      setNotice(STORAGE_FULL);
    }
  }, [game]);

  function save(next: Data): boolean {
    try {
      saveData(localStorage, next);
    } catch {
      setNotice(STORAGE_FULL);
      return false;
    }
    setData(next);
    return true;
  }

  function updatePrefs(patch: Partial<WalkPrefs>) {
    save({ ...data, prefs: { ...data.prefs, ...patch } });
  }

  function openMenu(scrollToSettings = false) {
    menu.current?.showModal();
    if (scrollToSettings) {
      requestAnimationFrame(() => menu.current?.querySelector('#walk-settings')?.scrollIntoView({ block: 'start' }));
    }
  }

  async function findStart(): Promise<LngLat | null> {
    if (usePin) return pin;
    setLocating(true);
    try {
      return await locate();
    } catch (error) {
      setNotice((error as Error).message);
      setUsePin(true);
      return null;
    } finally {
      setLocating(false);
    }
  }

  async function spinFrom(start: LngLat, targetMinutes: number, targetLabel: string, previous?: Loop) {
    dispatch({ type: 'spin' });
    try {
      const [loop] = await Promise.all([findLoop(start, targetMinutes, data, previous), pause(MIN_SPIN_MS)]);
      dispatch({ type: 'landed', found: { start, targetMinutes, targetLabel, loop } });
    } catch (error) {
      setNotice((error as Error).message);
      dispatch({ type: 'failed' });
    }
  }

  async function firstSpin() {
    setNotice('');
    const start = await findStart();
    if (!start) return;
    const targetMinutes = targetToMinutes(preset.value, data.prefs.targetUnit, data.mph);
    await spinFrom(start, targetMinutes, preset.describe);
  }

  function reroll({ start, targetMinutes, targetLabel, loop }: Found) {
    setNotice('');
    spinFrom(start, targetMinutes, targetLabel ?? `${Math.round(targetMinutes)} min`, loop);
  }

  function endWalk(message: string) {
    setFollow(false);
    setNotice(message);
    dispatch({ type: 'finish' });
  }

  function walkedIt({ targetMinutes, loop: { distance, minutes: walkMinutes, line } }: Found) {
    const walk = { id: crypto.randomUUID(), walkedAt: new Date().toISOString(), targetMinutes, distance, minutes: walkMinutes, line };
    if (save({ ...data, walks: [walk, ...data.walks] })) endWalk(`Saved. Walks so far: ${data.walks.length + 1}.`);
  }

  function saveBlock(name: string) {
    if (!save({ ...data, blocks: [...data.blocks, { id: crypto.randomUUID(), name, ...draft! }] })) return;
    setDraft(null);
    setNotice(`Blocked. Future loops will avoid it${found ? '; this one stays as it is' : ''}.`);
  }

  function tapMap(point: LngLat) {
    if (draft) setDraft({ ...draft, points: [...draft.points, point] });
    else if (game.phase === 'choose' && usePin) setPin(point);
  }

  const spinLabel = locating ? 'Finding you…' : usePin && !pin ? 'Tap the map to drop a pin' : 'Spin';
  const showBlockButton = !draft && game.phase !== 'spinning';
  const showMap = Boolean(draft) || usePin || game.phase !== 'choose';

  return (
    <main className={`app${showMap ? '' : ' map-minimal'}${game.phase === 'choose' && usePin && !draft ? ' pin-mode' : ''}`}>
      <div className="stage">
        <LoopMap
          line={found?.loop.line ?? null}
          blocked={blocked}
          pin={found?.start ?? (usePin ? pin : null)}
          pitStop={found?.loop.pitStop ?? null}
          me={game.phase === 'walking' ? live.position : null}
          meIsStale={live.status !== 'live'}
          follow={follow}
          initialCenter={found?.start ?? data.walks[0]?.line[0] ?? null}
          onTap={tapMap}
        />
        <div className="map-buttons">
          <button onClick={() => openMenu(false)}>Walks & settings</button>
          {showBlockButton && <button onClick={() => setDraft({ radius: BLOCK_RADIUS.street, points: [] })}>Block a street</button>}
          {game.phase === 'walking' && live.position && !draft && (
            <button onClick={() => setFollow(!follow)}>{follow ? 'Whole loop' : 'Follow me'}</button>
          )}
        </div>
        {game.phase === 'spinning' && <Shuffle />}
      </div>

      <div className="sheet">
        {notice && !draft && <p className="notice" role="alert">{notice}</p>}
        {draft ? (
          <BlockPanel draft={draft} onChange={setDraft} onSave={saveBlock} onCancel={() => setDraft(null)} />
        ) : game.phase === 'choose' ? (
          usePin ? (
            <>
              <p className="pin-prompt">{pin ? 'Pin dropped. Tap map to move it.' : 'Tap the map to pick a starting spot.'}</p>
              <div className="row" role="group" aria-label="Walk length">
                {presets.map((option, index) => (
                  <button key={option.value} aria-pressed={targetIndex === index} onClick={() => setTargetIndex(index)}>
                    {option.amount} {option.unit}
                  </button>
                ))}
              </div>
              <div className="row" role="group" aria-label="Starting point">
                <button aria-pressed={false} onClick={() => setUsePin(false)}>From here</button>
                <button aria-pressed={true} onClick={() => setUsePin(true)}>From a pin</button>
              </div>
              <button className="primary big" onClick={firstSpin} disabled={locating || !pin}>{spinLabel}</button>
            </>
          ) : (
            <>
              <h1>{HEADING[data.prefs.targetUnit]}</h1>
              <div className="times" role="group" aria-label="Walk length">
                {presets.map((option, index) => (
                  <button key={option.value} aria-pressed={targetIndex === index} onClick={() => setTargetIndex(index)}>
                    <Scribble seed={option.seed} />
                    <span><strong>{option.amount}</strong> {option.unit}</span>
                  </button>
                ))}
              </div>
              <div className="vibe-block">
                <p className="vibe-label">Walk vibe</p>
                <QuickVibes prefs={data.prefs} onChange={updatePrefs} onMore={() => openMenu(true)} />
              </div>
              <div className="choose-actions">
                <div className="row" role="group" aria-label="Starting point">
                  <button aria-pressed={true} onClick={() => setUsePin(false)}>From here</button>
                  <button aria-pressed={false} onClick={() => setUsePin(true)}>From a pin</button>
                </div>
                <button className="primary big" onClick={firstSpin} disabled={locating}>{spinLabel}</button>
              </div>
            </>
          )
        ) : game.phase === 'spinning' ? (
          <h1>Where to?</h1>
        ) : game.phase === 'result' ? (
          <Result
            found={game.found}
            final={game.final}
            prefs={data.prefs}
            onAccept={() => { setNotice(''); dispatch({ type: 'accept' }); }}
            onReroll={() => reroll(game.found)}
            onCancel={() => endWalk('')}
          />
        ) : (
          <>
            <LoopFacts loop={game.found.loop} showSteps={data.prefs.targetUnit === 'steps'} />
            {game.found.loop.pitStop && (
              <p className="pit-stop-note">
                ★ Pit stop: <strong>{game.found.loop.pitStop.name}</strong> ({PIT_STOP_LABEL[game.found.loop.pitStop.kind]})
              </p>
            )}
            <p className="small" role="status">{LIVE_STATUS[live.status]}</p>
            <button className="primary big" onClick={() => walkedIt(game.found)}>Walked it</button>
            <button onClick={() => endWalk('')}>Cancel walk</button>
          </>
        )}
      </div>
      <Menu dialog={menu} data={data} save={save} />
    </main>
  );
}
