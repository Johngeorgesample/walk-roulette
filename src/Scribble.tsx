import { useEffect, useState } from 'react';

const KNOTS = 9;
const SHUFFLE_MS = 170;

type Point = [number, number];
const midpoint = ([ax, ay]: Point, [bx, by]: Point) => `${((ax + bx) / 2).toFixed(1)} ${((ay + by) / 2).toFixed(1)}`;
// A cheap repeatable wobble, so each number always draws the same loop.
const wobble = (seed: number, i: number) => Math.abs(Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453) % 1;

function loopPath(seed: number): string {
  const knots = Array.from({ length: KNOTS }, (_, i): Point => {
    const angle = (i / KNOTS) * Math.PI * 2;
    const reach = 24 + wobble(seed, i) * 22;
    return [50 + Math.cos(angle) * reach, 50 + Math.sin(angle) * reach];
  });
  const curves = knots.map((knot, i) => `Q${knot.map((n) => n.toFixed(1)).join(' ')} ${midpoint(knot, knots[(i + 1) % KNOTS])}`);
  return `M${midpoint(knots.at(-1)!, knots[0])} ${curves.join(' ')} Z`;
}

export const Scribble = ({ seed }: { seed: number }) => (
  <svg className="scribble" viewBox="0 0 100 100" aria-hidden="true">
    <path d={loopPath(seed)} />
  </svg>
);

export function Shuffle() {
  const [seed, setSeed] = useState(1);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = setInterval(() => setSeed((n) => n + 1), SHUFFLE_MS);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="shuffle" role="status">
      <div key={seed} className="shuffle-card"><Scribble seed={seed} /></div>
      <p>Shuffling loops</p>
    </div>
  );
}
