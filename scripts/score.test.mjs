import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAYERS, EMPTY_DRAFT } from '../src/draft/logic.ts';
import { mergeMovie, profitOf, teamScore, missedMovies } from '../src/draft/score.ts';

const movie = (id, budget, gross) => ({ id, title: id, releaseDate: '2027-03-01', budget, gross, posterUrl: null });

test('published beats typed beats estimate', () => {
  const base = movie('a', null);
  const est = { budget: 100, basis: 'guess' };
  assert.equal(mergeMovie(base, est).budget, 100);
  assert.equal(mergeMovie(base, est).estimated, true);
  assert.equal(mergeMovie(base, est, {}, { budget: 80 }).budget, 80);
  const listed = mergeMovie(base, est, { budget: 90, gross: 300 }, { budget: 80, gross: 1 });
  assert.deepEqual([listed.budget, listed.gross, listed.estimated, listed.budgetEntered], [90, 300, false, false]);
});

test('bomb counts toward profit, not budget; penalty comes off gains', () => {
  const movies = new Map([movie('a', 1100, 3750), movie('b', 100, 50), movie('c', 40, 500)].map((m) => [m.id, m]));
  const state = { ...EMPTY_DRAFT, order: [...PLAYERS], picks: ['a'], bombs: [{ from: PLAYERS[1], to: PLAYERS[0], movieId: 'b' }] };
  const s = teamScore(state, movies, PLAYERS[0]);
  assert.equal(s.budget, 1100);
  assert.equal(s.profit, 1000 - 200);
  assert.equal(s.percent, 10);
  assert.equal(s.total, 720);
  assert.deepEqual(missedMovies(state, movies).map((m) => m.id), ['c']);
});

test('no score until both figures exist, or after a push to 2028', () => {
  assert.equal(profitOf(movie('a', 10, null)), null);
  assert.equal(profitOf({ ...movie('a', 10, 100), releaseDate: '2028-02-18' }), null);
});

test('bonus goes to everyone with the top guess, only once final, then is penalised', async () => {
  const { bonusFor, leaders, CATEGORIES } = await import('../src/draft/bonuses.ts');
  const movies = new Map([['a', movie('a', 10, 500)], ['b', movie('b', 10, 100)]]);
  const picks = { overall: { Nichols: 'A', Evan: ' a ', Ryan: 'b', Strange: 'Unlisted' } };
  const open = { ...EMPTY_DRAFT, predictions: { picks, gross: {}, final: ['overall'], locked: true } };
  assert.deepEqual(leaders(open.predictions, CATEGORIES[0], movies), []);
  const state = { ...open, predictions: { ...open.predictions, gross: { overall: { unlisted: 200 } } } };
  assert.equal(bonusFor(state, movies, 'Nichols'), 100);
  assert.equal(bonusFor(state, movies, 'Evan'), 100);
  assert.equal(bonusFor(state, movies, 'Ryan'), 0);
  assert.equal(bonusFor({ ...state, predictions: { ...state.predictions, final: [] } }, movies, 'Evan'), 0);
  assert.equal(teamScore({ ...state, order: [...PLAYERS] }, movies, 'Evan').total, 100);
});
