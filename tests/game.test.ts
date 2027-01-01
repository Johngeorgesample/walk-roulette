import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Found, type Game, type GameEvent, play } from '../src/game.ts';
import { loadGame, saveGame } from '../src/store.ts';
import { fakeStorage } from './fake-storage.ts';

const found = (targetMinutes: number) => ({ targetMinutes, start: [0, 0], loop: {} }) as unknown as Found;
const first = found(20);
const second = found(40);
const run = (...events: GameEvent[]) => events.reduce(play, { phase: 'choose' } as Game);

const SPIN: GameEvent = { type: 'spin' };
const landed = (f: Found): GameEvent => ({ type: 'landed', found: f });

test('the first loop can be re-rolled and the second is final', () => {
  assert.deepEqual(run(SPIN, landed(first)), { phase: 'result', found: first, final: false });
  assert.deepEqual(run(SPIN, landed(first), SPIN, landed(second)), { phase: 'result', found: second, final: true });
});

test('a final loop ignores further spins', () => {
  const final = run(SPIN, landed(first), SPIN, landed(second));
  assert.equal(play(final, SPIN), final);
});

test('a failed re-roll gives back the first loop and the re-roll', () => {
  const game = run(SPIN, landed(first), SPIN, { type: 'failed' });
  assert.deepEqual(game, { phase: 'result', found: first, final: false });
});

test('a late result cannot replace an accepted walk', () => {
  const walking = run(SPIN, landed(first), { type: 'accept' });
  assert.equal(play(walking, landed(second)), walking);
  assert.equal(play(walking, SPIN), walking);
});

test('reloading keeps a used re-roll used, and keeps an accepted walk', () => {
  const storage = fakeStorage();
  const final = run(SPIN, landed(first), SPIN, landed(second));
  saveGame(storage, final);
  assert.deepEqual(loadGame(storage), final);
  saveGame(storage, play(final, { type: 'accept' }));
  assert.equal(loadGame(storage).phase, 'walking');
});

test('reloading mid-spin does not get stuck spinning', () => {
  const storage = fakeStorage();
  saveGame(storage, run(SPIN));
  assert.equal(loadGame(storage).phase, 'choose');
});
