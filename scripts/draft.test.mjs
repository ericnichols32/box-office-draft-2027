import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAYERS, EMPTY_DRAFT, TOTAL_PICKS, pickerAt, makePick, makeBomb, drawBombs, undo,
  blockedReason, rosterOf, missingQuarters, penaltyPercent, dropPick, filled, taken,
} from '../src/draft/logic.ts';

const movies = new Map(
  Array.from({ length: 60 }, (_, i) => {
    const month = String((i % 12) + 1).padStart(2, '0');
    return [`m${i}`, { id: `m${i}`, title: `M${i}`, releaseDate: `2027-${month}-01`, budget: 100, posterUrl: null }];
  }),
);

function fullDraft() {
  let s = { ...EMPTY_DRAFT, order: [...PLAYERS] };
  while (s.picks.length < TOTAL_PICKS) {
    const m = [...movies.values()].find((x) => !blockedReason(s, movies, x));
    s = makePick(s, movies, m.id, s.picks.length);
  }
  return s;
}

test('snake order reverses every round', () => {
  assert.deepEqual([0, 3, 4, 7, 8].map((i) => pickerAt(PLAYERS, i)), [PLAYERS[0], PLAYERS[3], PLAYERS[3], PLAYERS[0], PLAYERS[0]]);
});

test('a full draft gives everyone 10 movies covering all quarters', () => {
  const s = fullDraft();
  for (const p of PLAYERS) {
    assert.equal(rosterOf(s, movies, p).length, 10);
    assert.deepEqual(missingQuarters(rosterOf(s, movies, p)), []);
  }
  assert.equal(s.bombs.length, 4);
});

test('late picks are limited to missing quarters', () => {
  const q1 = [...movies.values()].filter((m) => Number(m.releaseDate.slice(5, 7)) <= 3);
  // One player alone in the order, nine picks all in Q1 would strand Q2-Q4.
  let s = { ...EMPTY_DRAFT, order: [PLAYERS[0]] };
  for (let i = 0; i < 7; i++) s = makePick(s, movies, q1[i].id, i);
  assert.equal(s.picks.length, 7);
  assert.match(blockedReason(s, movies, q1[7]), /Q2 or Q3 or Q4/);
});

test('a stale or repeated pick is ignored', () => {
  const s = makePick({ ...EMPTY_DRAFT, order: [...PLAYERS] }, movies, 'm0', 0);
  assert.equal(makePick(s, movies, 'm1', 0), s);
  assert.equal(makePick(s, movies, 'm0', 1), s);
});

test('nobody ever bombs themselves, and each is bombed once', () => {
  for (let i = 0; i < 500; i++) {
    const bombs = drawBombs(PLAYERS);
    assert.ok(bombs.every((b) => b.from !== b.to));
    assert.equal(new Set(bombs.map((b) => b.to)).size, 4);
    assert.equal(new Set(bombs.map((b) => b.from)).size, 4);
  }
});

test('bombs must be undrafted, in turn, and can be undone', () => {
  const s = fullDraft();
  const first = s.bombs[0].from;
  assert.equal(makeBomb(s, s.picks[0], first), s);
  assert.equal(makeBomb(s, 'm59', s.bombs[1].from), s);
  const bombed = makeBomb(s, 'm59', first);
  assert.equal(bombed.bombs[0].movieId, 'm59');
  assert.deepEqual(undo(bombed), s);
});

test('each full $10M over the cap costs 1% of profit', () => {
  assert.deepEqual([900, 1009, 1010, 1050, 1100, 3000].map(penaltyPercent), [0, 0, 1, 5, 10, 100]);
});

test('dropping a movie frees it and keeps the turn until it is replaced', () => {
  let s = { ...EMPTY_DRAFT, order: ['Nichols', 'Evan'] };
  const pick = (id) => { s = makePick(s, movies, id, filled(s.picks)); };
  ['m0', 'm1', 'm2'].forEach(pick); // Nichols, Evan, Evan: now Nichols, round 2
  assert.equal(dropPick(s, 'm1', 'Nichols'), s); // not theirs
  assert.equal(dropPick(s, 'm1', 'Evan'), s); // not their turn
  const before = s;
  s = dropPick(s, 'm0', 'Nichols');
  const dropped = s;
  assert.equal(taken(s).has('m0'), false);
  assert.deepEqual(undo(dropped).picks, before.picks);
  pick('m3');
  assert.deepEqual(s.picks, ['m3', 'm1', 'm2']); // same turn
  assert.deepEqual(undo(s).picks, dropped.picks);
  pick('m4');
  assert.deepEqual(rosterOf(s, movies, 'Nichols').map((m) => m.id), ['m3', 'm4']);
  pick('m0'); // Evan's turn-mate can take the dropped movie later
  assert.equal(s.picks.filter((id) => id === 'm0').length, 1);
});
