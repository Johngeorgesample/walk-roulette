import type { LngLat } from './metrics.ts';
import type { Loop } from './scoring.ts';

export type Found = { start: LngLat; targetMinutes: number; targetLabel?: string; loop: Loop };

export type Game =
  | { phase: 'choose' }
  | { phase: 'spinning'; previous: Found | null }
  | { phase: 'result'; found: Found; final: boolean }
  | { phase: 'walking'; found: Found };

export type GameEvent =
  | { type: 'spin' }
  | { type: 'landed'; found: Found }
  | { type: 'failed' }
  | { type: 'accept' }
  | { type: 'finish' };

function spin(game: Game): Game {
  if (game.phase === 'choose') return { phase: 'spinning', previous: null };
  if (game.phase === 'result' && !game.final) return { phase: 'spinning', previous: game.found };
  return game;
}

/** A spin that found nothing costs nothing: the earlier loop and the re-roll both come back. */
export function undoSpin(game: Game): Game {
  if (game.phase !== 'spinning') return game;
  return game.previous ? { phase: 'result', found: game.previous, final: false } : { phase: 'choose' };
}

export function play(game: Game, event: GameEvent): Game {
  switch (event.type) {
    case 'spin':
      return spin(game);
    case 'landed':
      return game.phase === 'spinning' ? { phase: 'result', found: event.found, final: game.previous !== null } : game;
    case 'failed':
      return undoSpin(game);
    case 'accept':
      return game.phase === 'result' ? { phase: 'walking', found: game.found } : game;
    case 'finish':
      return game.phase === 'walking' || game.phase === 'result' ? { phase: 'choose' } : game;
  }
}
