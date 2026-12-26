// Prediction bonuses. Same rule as 2026: among the players' own guesses, the one
// that grossed the most wins, and everybody who made it gets the money.
import { PLAYERS, type DraftState, type Movie, type Player } from './logic.ts';

export const BONUS_VALUE = 100; // $ millions

export const CATEGORIES = [
  { id: 'overall', label: 'Highest Grossing Overall', movie: true },
  { id: 'studio', label: 'Highest Grossing Studio', movie: false },
  { id: 'original', label: 'Highest Grossing Original', movie: true },
  { id: 'horror', label: 'Highest Grossing Horror', movie: true },
  { id: 'actor', label: 'Highest Grossing Actor', movie: false },
] as const;
export type Category = (typeof CATEGORIES)[number];
export type CategoryId = Category['id'];

export interface Predictions {
  picks: Partial<Record<CategoryId, Partial<Record<Player, string>>>>;
  /** Typed-in grosses, by category then guess. */
  gross: Partial<Record<CategoryId, Record<string, number>>>;
  /** Categories whose winner has been declared and paid. */
  final: CategoryId[];
  locked: boolean;
}

export const NO_PREDICTIONS: Predictions = { picks: {}, gross: {}, final: [], locked: false };

/** Two spellings of the same guess count as one. */
export const guessKey = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.#$/[\]]/g, '') || '-';

export const predictionsOf = (s: DraftState): Predictions => ({ ...NO_PREDICTIONS, ...s.predictions });

export const allGuessed = (p: Predictions) => CATEGORIES.every((c) => PLAYERS.every((n) => p.picks[c.id]?.[n]?.trim()));

/** What a guess has grossed: the movie's own figure if it is on the list, else what was typed in. */
export function guessGross(p: Predictions, category: Category, guess: string, movies: Map<string, Movie>): number | null {
  const key = guessKey(guess);
  if (category.movie) {
    const match = [...movies.values()].find((m) => guessKey(m.title) === key);
    if (match?.gross != null) return match.gross;
  }
  return p.gross[category.id]?.[key] ?? null;
}

/** Who is ahead. Nobody until every guess in the category has a figure. */
export function leaders(p: Predictions, category: Category, movies: Map<string, Movie>): Player[] {
  const rows = PLAYERS.flatMap((player) => {
    const guess = p.picks[category.id]?.[player]?.trim();
    return guess ? [{ player, gross: guessGross(p, category, guess, movies) }] : [];
  });
  if (!rows.length || rows.some((r) => r.gross === null)) return [];
  const best = Math.max(...rows.map((r) => r.gross!));
  return rows.filter((r) => r.gross === best).map((r) => r.player);
}

/** Money is paid only once a category is declared final. */
export function bonusFor(state: DraftState, movies: Map<string, Movie>, player: Player): number {
  const p = predictionsOf(state);
  return CATEGORIES.filter((c) => p.final.includes(c.id) && leaders(p, c, movies).includes(player)).length * BONUS_VALUE;
}
