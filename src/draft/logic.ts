// The draft rules, with no UI or database in them so they can be tested alone.

export const PLAYERS = ['Nichols', 'Evan', 'Ryan', 'Strange'] as const;
export type Player = (typeof PLAYERS)[number];

export const ROUNDS = 10;
export const TOTAL_PICKS = ROUNDS * PLAYERS.length;
export const BUDGET_CAP = 1000; // $ millions
export const PENALTY_STEP = 10; // $ millions over the cap; each full step costs 1% of total profit

export interface Movie {
  id: string;
  title: string;
  releaseDate: string; // YYYY-MM-DD
  budget: number | null; // $ millions
  estimated?: boolean; // true when nobody has published the budget
  basis?: string; // where an estimate came from
  posterUrl: string | null;
  gross?: number | null; // worldwide, $ millions
  budgetEntered?: boolean; // budget typed in by one of the players
  grossEntered?: boolean; // gross typed in by one of the players
}

export interface Bomb {
  from: Player;
  to: Player;
  movieId: string | null;
}

export interface DraftState {
  order: Player[] | null;
  picks: string[]; // movie ids, in pick order
  bombs: Bomb[] | null; // in bombing order
  added: Movie[]; // titles typed in by hand
  predictions?: import('./bonuses').Predictions;
}

export const EMPTY_DRAFT: DraftState = { order: null, picks: [], bombs: null, added: [] };

const OLD_NAMES: Record<string, Player> = { 'Eric Nichols': 'Nichols', 'Eric Strange': 'Strange' };
const rename = (name: string) => OLD_NAMES[name] ?? (name as Player);

/** A draft saved before two players were renamed still has their full names. */
export const withCurrentNames = (s: DraftState): DraftState => ({
  ...s,
  order: s.order?.map(rename) ?? null,
  bombs: s.bombs?.map((b) => ({ ...b, from: rename(b.from), to: rename(b.to) })) ?? null,
});

export const quarterOf = (m: Movie) => Math.ceil(Number(m.releaseDate.slice(5, 7)) / 3);

/** Who makes pick number `index` (0-based) in a snake draft. */
export function pickerAt(order: Player[], index: number): Player {
  const n = order.length;
  const seat = index % n;
  return order[Math.floor(index / n) % 2 === 0 ? seat : n - 1 - seat];
}

export function rosterOf(state: DraftState, movies: Map<string, Movie>, player: Player): Movie[] {
  if (!state.order) return [];
  const order = state.order;
  return state.picks.flatMap((id, i) => (pickerAt(order, i) === player ? (movies.get(id) ?? []) : []));
}

export function missingQuarters(roster: Movie[]): number[] {
  const have = new Set(roster.map(quarterOf));
  return [1, 2, 3, 4].filter((q) => !have.has(q));
}

export const spent = (roster: Movie[]) => roster.reduce((sum, m) => sum + (m.budget ?? 0), 0);

/**
 * Percent of total profit lost at year end: 1 for every full $10M over the
 * cap. Going over is allowed, just costly.
 */
export const penaltyPercent = (total: number) =>
  Math.min(100, Math.floor(Math.max(0, total - BUDGET_CAP) / PENALTY_STEP));

/** Why this movie cannot be picked right now, or null if it can. */
export function blockedReason(state: DraftState, movies: Map<string, Movie>, movie: Movie): string | null {
  if (!state.order) return 'Set the draft order first';
  if (state.picks.includes(movie.id)) return 'Already drafted';
  if (state.picks.length >= TOTAL_PICKS) return 'The draft is over';
  const roster = rosterOf(state, movies, pickerAt(state.order, state.picks.length));
  const stillMissing = missingQuarters([...roster, movie]);
  const picksAfter = ROUNDS - roster.length - 1;
  if (stillMissing.length > picksAfter) {
    return `Must pick from ${missingQuarters(roster).map((q) => `Q${q}`).join(' or ')}`;
  }
  return null;
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Randomizes who bombs whom and who goes first. Everyone gives one and gets
 * one, never to themselves; two players bombing each other is allowed.
 */
export function drawBombs(players: readonly Player[], random: () => number = Math.random): Bomb[] {
  let targets = shuffle(players, random);
  while (targets.some((t, i) => t === players[i])) targets = shuffle(players, random);
  const bombs = players.map((from, i) => ({ from, to: targets[i], movieId: null }));
  return shuffle(bombs, random);
}

export const taken = (state: DraftState) =>
  new Set([...state.picks, ...(state.bombs?.flatMap((b) => b.movieId ?? []) ?? [])]);

// Every change returns a new state, or the same object when it is not allowed.
// The database applies these inside a transaction, so two people tapping at
// once cannot both get the pick.

export function makePick(
  state: DraftState,
  movies: Map<string, Movie>,
  movieId: string,
  expectedPicks: number,
  random: () => number = Math.random,
): DraftState {
  const movie = movies.get(movieId);
  if (!movie || !state.order || state.picks.length !== expectedPicks) return state;
  if (blockedReason(state, movies, movie)) return state;
  const picks = [...state.picks, movieId];
  return { ...state, picks, bombs: picks.length === TOTAL_PICKS ? drawBombs(state.order, random) : null };
}

export function makeBomb(state: DraftState, movieId: string, expectedBomber: Player): DraftState {
  const turn = state.bombs?.findIndex((b) => b.movieId === null) ?? -1;
  if (!state.bombs || turn === -1 || state.bombs[turn].from !== expectedBomber) return state;
  if (taken(state).has(movieId)) return state;
  return { ...state, bombs: state.bombs.map((b, i) => (i === turn ? { ...b, movieId } : b)) };
}

/** Takes back the last pick or bomb. The bomb draw itself is kept once a bomb is placed. */
export function undo(state: DraftState): DraftState {
  const placed = state.bombs?.filter((b) => b.movieId !== null).length ?? 0;
  if (state.bombs && placed > 0) {
    return { ...state, bombs: state.bombs.map((b, i) => (i === placed - 1 ? { ...b, movieId: null } : b)) };
  }
  if (!state.picks.length) return { ...state, order: null };
  return { ...state, picks: state.picks.slice(0, -1), bombs: null };
}
