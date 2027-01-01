import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { BlockPanel, type Draft } from './BlockPanel.tsx';
import { type Found, play } from './game.ts';
import { LoopMap } from './LoopMap.tsx';
import { type Live, locate, useLivePosition } from './location.ts';
import { Menu } from './Menu.tsx';
import { type LngLat, METERS_PER_MILE } from './metrics.ts';
import { type Loop, timeMiss } from './scoring.ts';
import { Scribble, Shuffle } from './Scribble.tsx';
import { findLoop } from './spin.ts';
import { BLOCK_RADIUS, blockCircles, type Data, loadData, loadGame, saveData, saveGame } from './store.ts';

const MINUTES = [20, 40, 60];
const MIN_SPIN_MS = 1800;
const CLOSE_ENOUGH = 0.2;
const WORTH_MENTIONING_MI = 0.05;
const STORAGE_FULL = "Couldn't save: this phone's storage for the app is full. Export your walks, then try again.";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const inMiles = (meters: number) => meters / METERS_PER_MILE;

const LIVE_STATUS: Record<Live['status'], string> = {
  finding: 'Finding you…',
  live: 'The blue dot is you.',
  lost: 'Location signal lost. Your route is still here.',
  denied: 'Location is off, so you won’t see yourself on the map. The route still works.',
};

function roadNotes(loop: Loop): string[] {
  const stretch = (share: number) => inMiles(share * loop.distance);
  const notes: [number, (mi: string) => string][] = [
    [stretch(loop.majorRoad), (mi) => `About ${mi} mi on main roads.`],
    [stretch(loop.connectorRoad), (mi) => `About ${mi} mi on through roads.`],
  ];
  const roads = notes.filter(([mi]) => mi >= WORTH_MENTIONING_MI).map(([mi, describe]) => describe(mi.toFixed(1)));
  return loop.roughPath > 0 ? [...roads, 'Uses an unpaved or barely mapped path. It may not be there.'] : roads;
}

const LoopFacts = ({ loop }: { loop: Loop }) => (
  <p className="facts"><strong>{Math.round(loop.minutes)} min</strong> <span>{inMiles(loop.distance).toFixed(1)} miles</span></p>
);

type ResultProps = { found: Found; final: boolean; onAccept: () => void; onReroll: () => void; onCancel: () => void };
function Result({ found: { loop, targetMinutes }, final, onAccept, onReroll, onCancel }: ResultProps) {
  return (
    <>
      {timeMiss(loop, targetMinutes) > CLOSE_ENOUGH && <p className="notice">Closest I could find to {targetMinutes} min</p>}
      <LoopFacts loop={loop} />
      <p className="small">{roadNotes(loop).join(' ')} Sidewalks and crossings aren't checked.</p>
      <button className="primary big" onClick={onAccept}>Walk this loop</button>
      {final ? <p className="small">That was your re-roll. This one's final.</p> : <button onClick={onReroll}>Use my one re-roll</button>}
      <button onClick={onCancel}>Cancel walk</button>
    </>
  );
}

export function App() {
  const [data, setData] = useState(() => loadData(localStorage));
  const [game, dispatch] = useReducer(play, null, () => loadGame(localStorage));
  const [minutes, setMinutes] = useState(20);
  const [usePin, setUsePin] = useState(false);
  const [pin, setPin] = useState<LngLat | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [follow, setFollow] = useState(false);
  const [notice, setNotice] = useState('');
  const [locating, setLocating] = useState(false);
  const menu = useRef<HTMLDialogElement>(null);
  const live = useLivePosition(game.phase === 'walking');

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

  async function spinFrom(start: LngLat, targetMinutes: number, previous?: Loop) {
    dispatch({ type: 'spin' });
    try {
      const [loop] = await Promise.all([findLoop(start, targetMinutes, data, previous), pause(MIN_SPIN_MS)]);
      dispatch({ type: 'landed', found: { start, targetMinutes, loop } });
    } catch (error) {
      setNotice((error as Error).message);
      dispatch({ type: 'failed' });
    }
  }

  async function firstSpin() {
    setNotice('');
    const start = await findStart();
    if (start) await spinFrom(start, minutes);
  }

  function reroll({ start, targetMinutes, loop }: Found) {
    setNotice('');
    spinFrom(start, targetMinutes, loop);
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

  return (
    <main className="app">
      <div className="stage">
        <LoopMap
          line={found?.loop.line ?? null}
          blocked={blocked}
          pin={found?.start ?? (usePin ? pin : null)}
          me={game.phase === 'walking' ? live.position : null}
          meIsStale={live.status !== 'live'}
          follow={follow}
          initialCenter={found?.start ?? data.walks[0]?.line[0] ?? null}
          onTap={tapMap}
        />
        <div className="map-buttons">
          <button onClick={() => menu.current?.showModal()}>Walks & settings</button>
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
          <>
            <h1>How long have you got?</h1>
            <div className="times" role="group" aria-label="Walk length">
              {MINUTES.map((option) => (
                <button key={option} aria-pressed={minutes === option} onClick={() => setMinutes(option)}>
                  <Scribble seed={option} />
                  <span><strong>{option}</strong> min</span>
                </button>
              ))}
            </div>
            <div className="row" role="group" aria-label="Starting point">
              <button aria-pressed={!usePin} onClick={() => setUsePin(false)}>From here</button>
              <button aria-pressed={usePin} onClick={() => setUsePin(true)}>From a pin</button>
            </div>
            <button className="primary big" onClick={firstSpin} disabled={locating || (usePin && !pin)}>{spinLabel}</button>
          </>
        ) : game.phase === 'spinning' ? (
          <h1>Where to?</h1>
        ) : game.phase === 'result' ? (
          <Result found={game.found} final={game.final} onAccept={() => { setNotice(''); dispatch({ type: 'accept' }); }} onReroll={() => reroll(game.found)} onCancel={() => endWalk('')} />
        ) : (
          <>
            <LoopFacts loop={game.found.loop} />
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
