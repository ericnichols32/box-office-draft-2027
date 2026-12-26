// Season scoring, with no UI in it so it can be tested alone.
import { bonusFor } from './bonuses.ts';
import { penaltyPercent, rosterOf, spent, taken, type DraftState, type Movie, type Player } from './logic.ts';

export interface Estimate { budget: number; basis: string }
export interface Figure { budget?: number; gross?: number; releaseDate?: string; posterUrl?: string }
export interface Entered { budget?: number; gross?: number }

/**
 * Combines what we know about a movie. A published figure always wins; a number
 * typed in by a player only fills a blank; an estimate is the last resort.
 */
export function mergeMovie(base: Movie, estimate?: Estimate, figure: Figure = {}, entered: Entered = {}): Movie {
  const published = figure.budget ?? (base.estimated ? null : base.budget);
  const fallback = base.estimated ? base.budget : (estimate?.budget ?? null);
  const budget = published ?? entered.budget ?? fallback;
  const budgetEntered = published === null && entered.budget !== undefined;
  return {
    ...base,
    budget,
    budgetEntered,
    estimated: published === null && !budgetEntered && budget !== null,
    basis: published === null && !budgetEntered ? (base.basis ?? estimate?.basis) : undefined,
    gross: figure.gross ?? entered.gross ?? null,
    grossEntered: figure.gross === undefined && entered.gross !== undefined,
    releaseDate: figure.releaseDate ?? base.releaseDate,
    posterUrl: base.posterUrl ?? figure.posterUrl ?? null,
  };
}

/** A movie pushed out of 2027 no longer scores. */
export const pushed = (m: Movie) => m.releaseDate > '2027-12-31';

export function profitOf(m: Movie): number | null {
  if (pushed(m) || m.gross == null || m.budget === null) return null;
  return m.gross - 2.5 * m.budget;
}

export function teamScore(state: DraftState, movies: Map<string, Movie>, player: Player) {
  const roster = rosterOf(state, movies, player);
  const bomb = state.bombs?.find((b) => b.to === player && b.movieId);
  const bombMovie = bomb?.movieId ? movies.get(bomb.movieId) : undefined;
  const rows: { movie: Movie; from?: Player }[] = roster.map((movie) => ({ movie }));
  if (bomb && bombMovie) rows.push({ movie: bombMovie, from: bomb.from });

  // The bomb counts toward profit but never against the budget.
  const budget = spent(roster);
  const gross = rows.reduce((sum, r) => sum + (r.movie.gross ?? 0), 0);
  const profit = rows.reduce((sum, r) => sum + (profitOf(r.movie) ?? 0), 0);
  const percent = penaltyPercent(budget);
  const bonus = bonusFor(state, movies, player);
  const earned = profit + bonus;
  // A percentage of a loss would reward overspending, so it applies to gains only.
  const penalty = earned > 0 ? (earned * percent) / 100 : 0;
  return { roster, rows, budget, gross, profit, bonus, percent, penalty, total: earned - penalty };
}

/** The ten most profitable movies nobody drafted or bombed with. Winners only. */
export function missedMovies(state: DraftState, movies: Map<string, Movie>): Movie[] {
  const used = taken(state);
  return [...movies.values()]
    .filter((m) => !used.has(m.id) && (profitOf(m) ?? 0) > 0)
    .sort((a, b) => profitOf(b)! - profitOf(a)!)
    .slice(0, 10);
}
