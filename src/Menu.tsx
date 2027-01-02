import { type ChangeEvent, type RefObject, useState } from 'react';
import { activePrefCount, DEFAULT_PREFS, type WalkPrefs } from './prefs.ts';
import { type Data, MPH, mergeData, parseData } from './store.ts';

const miles = (meters: number) => `${(meters / 1609.344).toFixed(1)} mi`;
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

type Props = { dialog: RefObject<HTMLDialogElement | null>; data: Data; save: (data: Data) => boolean };

function download(file: File) {
  const url = URL.createObjectURL(file);
  Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function exportData(data: Data) {
  const name = `walk-roulette-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([JSON.stringify(data, null, 2)], name, { type: 'application/json' });
  // Home-screen apps on iOS can't reliably download, but they can share to Files.
  const canShare = matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] });
  if (!canShare) return download(file);
  await navigator.share({ files: [file] }).catch((error) => {
    if (error.name !== 'AbortError') download(file);
  });
}

function Pace({ data, save }: Omit<Props, 'dialog'>) {
  const change = (step: number) => save({ ...data, mph: Math.min(MPH.max, Math.max(MPH.min, data.mph + step)) });
  return (
    <section>
      <h3>Walking pace</h3>
      <div className="stepper">
        <button onClick={() => change(-MPH.step)} disabled={data.mph <= MPH.min} aria-label="Slower">−</button>
        <output>{data.mph} mph</output>
        <button onClick={() => change(MPH.step)} disabled={data.mph >= MPH.max} aria-label="Faster">+</button>
      </div>
    </section>
  );
}

type Choice<T extends string> = { value: T; label: string };

function ChoiceRow<T extends string>({
  label,
  value,
  options,
  onChange,
  compact = false,
}: {
  label: string;
  value: T;
  options: Choice<T>[];
  onChange: (next: T) => void;
  compact?: boolean;
}) {
  return (
    <div className="pref-group">
      <p className="pref-label">{label}</p>
      <div className={compact ? 'pref-wrap' : 'row'} role="group" aria-label={label}>
        {options.map((opt) => (
          <button key={opt.value} type="button" aria-pressed={value === opt.value} onClick={() => onChange(opt.value)}>
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function WalkPreferences({ data, save }: Omit<Props, 'dialog'>) {
  const { prefs } = data;
  const update = (patch: Partial<WalkPrefs>) => save({ ...data, prefs: { ...prefs, ...patch } });
  const hasCustom = activePrefCount(prefs) > 0 || prefs.targetUnit !== DEFAULT_PREFS.targetUnit;

  return (
    <section id="walk-settings">
      <div className="section-head">
        <h3>Walk settings</h3>
        {hasCustom && (
          <button type="button" className="reset-btn" onClick={() => save({ ...data, prefs: { ...DEFAULT_PREFS } })}>
            Reset
          </button>
        )}
      </div>

      <ChoiceRow
        label="Measure walks by"
        value={prefs.targetUnit}
        options={[
          { value: 'minutes', label: 'Minutes' },
          { value: 'miles', label: 'Miles' },
          { value: 'steps', label: 'Steps' },
        ]}
        onChange={(targetUnit) => update({ targetUnit })}
      />

      <ChoiceRow
        label="Environment"
        value={prefs.setting}
        options={[
          { value: 'any', label: 'Any' },
          { value: 'nature', label: 'Nature' },
          { value: 'urban', label: 'Urban' },
        ]}
        onChange={(setting) => update({ setting })}
      />

      <ChoiceRow
        label="Hills & incline"
        value={prefs.incline}
        options={[
          { value: 'any', label: 'Any' },
          { value: 'flat', label: 'Flat' },
          { value: 'hilly', label: 'Hilly' },
        ]}
        onChange={(incline) => update({ incline })}
      />

      <div className="pref-group">
        <p className="pref-label">Surface, lighting & scenery</p>
        <div className="pref-wrap" role="group" aria-label="Surface, lighting and scenery">
          <button
            type="button"
            aria-pressed={prefs.pavedOnly}
            onClick={() => update({ pavedOnly: !prefs.pavedOnly, ...(!prefs.pavedOnly && prefs.stairs === 'seek' ? { stairs: 'avoid' } : {}) })}
          >
            Paved / stroller
          </button>
          <button type="button" aria-pressed={prefs.afterDark} onClick={() => update({ afterDark: !prefs.afterDark })}>
            After dark
          </button>
          <button type="button" aria-pressed={prefs.nearWater} onClick={() => update({ nearWater: !prefs.nearWater })}>
            Near water
          </button>
        </div>
      </div>

      <ChoiceRow
        label="Stairs"
        value={prefs.stairs}
        options={[
          { value: 'any', label: 'Any' },
          { value: 'avoid', label: 'Avoid' },
          { value: 'seek', label: 'Seek out' },
        ]}
        onChange={(stairs) => update({ stairs, ...(stairs === 'seek' ? { pavedOnly: false } : {}) })}
      />

      <ChoiceRow
        label="Traffic & quietness"
        value={prefs.traffic}
        options={[
          { value: 'quiet', label: 'Quiet' },
          { value: 'balanced', label: 'Balanced' },
          { value: 'main_ok', label: 'Main OK' },
        ]}
        onChange={(traffic) => update({ traffic })}
      />

      <ChoiceRow
        label="Exploration"
        value={prefs.novelty}
        options={[
          { value: 'any', label: 'Repeats OK' },
          { value: 'prefer_new', label: 'Prefer new' },
          { value: 'uncharted', label: 'Uncharted' },
        ]}
        onChange={(novelty) => update({ novelty })}
      />

      <ChoiceRow
        label="Direction nudge"
        value={prefs.direction}
        options={[
          { value: 'any', label: 'Any' },
          { value: 'N', label: 'N' },
          { value: 'E', label: 'E' },
          { value: 'S', label: 'S' },
          { value: 'W', label: 'W' },
        ]}
        onChange={(direction) => update({ direction })}
      />

      <ChoiceRow
        label="Route feel"
        value={prefs.turns}
        options={[
          { value: 'any', label: 'Any' },
          { value: 'simple', label: 'Simple turns' },
          { value: 'meandering', label: 'Meandering' },
        ]}
        onChange={(turns) => update({ turns })}
      />

      <ChoiceRow
        label="Loop shape"
        value={prefs.loopStyle}
        options={[
          { value: 'strict', label: 'Strict loop' },
          { value: 'balanced', label: 'Balanced' },
          { value: 'lollipop_ok', label: 'Lollipop OK' },
        ]}
        onChange={(loopStyle) => update({ loopStyle })}
      />

      <ChoiceRow
        label="Surprise pit stop"
        value={prefs.pitStop}
        compact
        options={[
          { value: 'none', label: 'None' },
          { value: 'coffee', label: 'Coffee' },
          { value: 'park', label: 'Park' },
          { value: 'bakery', label: 'Bakery' },
          { value: 'viewpoint', label: 'Viewpoint' },
        ]}
        onChange={(pitStop) => update({ pitStop })}
      />
    </section>
  );
}

function Blocks({ data, save }: Omit<Props, 'dialog'>) {
  return (
    <section>
      <h3>Places to avoid</h3>
      {data.blocks.length === 0 && <p>Nothing blocked. Use “Block a street” on the map to add one.</p>}
      <ul>
        {data.blocks.map((block) => (
          <li key={block.id}>
            <span>{block.name}</span>
            <button onClick={() => save({ ...data, blocks: data.blocks.filter(({ id }) => id !== block.id) })} aria-label={`Unblock ${block.name}`}>
              Unblock
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const Walks = ({ data }: { data: Data }) => (
  <section>
    <h3>Walks</h3>
    {data.walks.length === 0 && <p>No walks yet. Spin one.</p>}
    <ul>
      {data.walks.map((walk) => (
        <li key={walk.id}>
          <span>{day(walk.walkedAt)}</span>
          <span>{miles(walk.distance)}, {Math.round(walk.minutes)} min</span>
        </li>
      ))}
    </ul>
  </section>
);

function Backup({ data, save }: Omit<Props, 'dialog'>) {
  const [note, setNote] = useState('');

  async function importFile({ target }: ChangeEvent<HTMLInputElement>) {
    const file = target.files?.[0];
    if (!file) return;
    try {
      const merged = mergeData(data, parseData(await file.text()));
      const added = [plural(merged.walks.length - data.walks.length, 'walk'), plural(merged.blocks.length - data.blocks.length, 'blocked place')];
      setNote(save(merged) ? `Added ${added.join(' and ')}.` : 'Not enough storage on this phone to import that file.');
    } catch {
      setNote("That file isn't a Walk Roulette export. Nothing changed.");
    }
    target.value = '';
  }

  return (
    <section>
      <h3>Backup</h3>
      <p>Everything is stored only on this device.</p>
      <div className="row">
        <button onClick={() => exportData(data)}>Export</button>
        <label className="button">
          Import
          <input type="file" accept=".json,application/json" onChange={importFile} />
        </label>
      </div>
      <p role="status">{note}</p>
    </section>
  );
}

export function Menu({ dialog, data, save }: Props) {
  return (
    <dialog ref={dialog} className="menu" aria-label="Walks and settings">
      <div className="menu-body">
        <Walks data={data} />
        <Blocks data={data} save={save} />
        <Pace data={data} save={save} />
        <WalkPreferences data={data} save={save} />
        <Backup data={data} save={save} />
      </div>
      <form method="dialog"><button className="primary">Done</button></form>
    </dialog>
  );
}
