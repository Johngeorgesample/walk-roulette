import { useState } from 'react';
import { type Block, BLOCK_RADIUS } from './store.ts';

export type Draft = Pick<Block, 'radius' | 'points'>;
type Props = { draft: Draft; onChange: (draft: Draft) => void; onSave: (name: string) => void; onCancel: () => void };

export function BlockPanel({ draft, onChange, onSave, onCancel }: Props) {
  const [name, setName] = useState('');
  const isArea = draft.radius !== BLOCK_RADIUS.street;
  const fallbackName = isArea ? 'Blocked area' : 'Blocked street';
  return (
    <>
      <h2>Tap the map where you don't want to go</h2>
      <div className="row" role="group" aria-label="What to block">
        <button aria-pressed={!isArea} onClick={() => onChange({ ...draft, radius: BLOCK_RADIUS.street })}>Street or path</button>
        <button aria-pressed={isArea} onClick={() => onChange({ ...draft, radius: 150 })}>Whole area</button>
      </div>
      {isArea ? (
        <label className="slider">
          Size
          <input type="range" min={BLOCK_RADIUS.areaMin} max={BLOCK_RADIUS.areaMax} step={10} value={draft.radius}
            onChange={(event) => onChange({ ...draft, radius: Number(event.target.value) })} />
        </label>
      ) : (
        <p>Tap the middle of each block you want to skip, away from corners.</p>
      )}
      <input type="text" value={name} onChange={(event) => setName(event.target.value)} placeholder={fallbackName} aria-label="Name" maxLength={60} enterKeyHint="done" />
      <div className="row">
        <button onClick={onCancel}>Cancel</button>
        <button onClick={() => onChange({ ...draft, points: draft.points.slice(0, -1) })} disabled={!draft.points.length}>Undo</button>
        <button className="primary" onClick={() => onSave(name.trim() || fallbackName)} disabled={!draft.points.length}>Block</button>
      </div>
    </>
  );
}
