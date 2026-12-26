import {
  BONUS_VALUE,
  CATEGORIES,
  allGuessed,
  guessGross,
  guessKey,
  leaders,
  predictionsOf,
  type Category,
  type Predictions,
} from './draft/bonuses';
import { PLAYERS, type DraftState, type Movie, type Player } from './draft/logic';

const STUDIOS = ['Disney', 'Universal', 'Warner Bros.', 'Sony', 'Paramount', 'Lionsgate', 'Amazon MGM', '20th Century', 'A24'];

interface Props {
  state: DraftState;
  movies: Map<string, Movie>;
  save: (change: (s: DraftState) => DraftState) => void;
}

const money = (m: number) => (m >= 1000 ? `$${+(m / 1000).toFixed(2)}B` : `$${+m.toFixed(1)}M`);

export function Bonuses({ state, movies, save }: Props) {
  const p = predictionsOf(state);
  const change = (edit: (current: Predictions) => Predictions) =>
    save((s) => ({ ...s, predictions: edit(predictionsOf(s)) }));

  const setGuess = (category: Category, player: Player, guess: string) =>
    change((c) =>
      c.locked ? c : { ...c, picks: { ...c.picks, [category.id]: { ...c.picks[category.id], [player]: guess.trim() } } },
    );

  const enterGross = (category: Category, guess: string) => {
    const answer = window.prompt(`Worldwide gross for ${guess}, in millions of dollars. Leave blank to clear.`, '');
    if (answer === null) return;
    const value = answer.trim() === '' ? null : Number(answer.replace(/[$,M\s]/gi, ''));
    if (value !== null && !(value >= 0)) return window.alert('Enter a number, such as 850 for $850M.');
    change((c) => {
      const gross = { ...c.gross[category.id] };
      if (value === null) delete gross[guessKey(guess)];
      else gross[guessKey(guess)] = value;
      return { ...c, gross: { ...c.gross, [category.id]: gross } };
    });
  };

  return (
    <section className="bonus-section">
      <h3 className="bonus-title">🏆 Prediction Bonuses — ${BONUS_VALUE}M Each</h3>
      <datalist id="movie-titles">
        {[...movies.values()].map((m) => (
          <option key={m.id} value={m.title} />
        ))}
      </datalist>
      <datalist id="studios">
        {STUDIOS.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>

      <div className="bonus-grid">
        {CATEGORIES.map((category) => {
          const ahead = leaders(p, category, movies);
          const isFinal = p.final.includes(category.id);
          return (
            <div key={category.id} className="bonus-card">
              <div className="bonus-label">{category.label}</div>
              <div className="bonus-table">
                {PLAYERS.map((player) => {
                  const guess = p.picks[category.id]?.[player] ?? '';
                  const gross = guess ? guessGross(p, category, guess, movies) : null;
                  const wins = ahead.includes(player);
                  return (
                    <div key={player} className={`bonus-row ${isFinal && wins ? 'pick-winner' : ''}`}>
                      <span className="bt-player">{player}</span>
                      {p.locked ? (
                        <span className="bt-pick">{guess || '—'}</span>
                      ) : (
                        <input
                          // Remounts when someone else's device changes the guess.
                          key={guess}
                          className="bt-input"
                          aria-label={`${player}: ${category.label}`}
                          defaultValue={guess}
                          placeholder={category.id === 'actor' ? 'Actor' : category.id === 'studio' ? 'Studio' : 'Movie'}
                          list={category.id === 'studio' ? 'studios' : category.movie ? 'movie-titles' : undefined}
                          onBlur={(e) => e.target.value.trim() !== guess && setGuess(category, player, e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                        />
                      )}
                      {p.locked && guess && (
                        <button className="bonus-gross" title="Enter the gross" onClick={() => enterGross(category, guess)}>
                          {gross === null ? 'add gross' : money(gross)}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {p.locked && (
                <div className="bonus-status">
                  <span className={isFinal ? 'status-gross-winner' : 'status-pending'}>
                    {ahead.length ? `${ahead.join(' & ')} ${isFinal ? `+$${BONUS_VALUE}M` : 'ahead'}` : '⏳ Pending'}
                  </span>
                  {(isFinal || ahead.length > 0) && (
                    <button
                      className="bonus-final"
                      onClick={() =>
                        window.confirm(isFinal ? `Reopen ${category.label}?` : `Make ${category.label} final and pay it out?`) &&
                        change((c) => ({
                          ...c,
                          final: isFinal ? c.final.filter((id) => id !== category.id) : [...c.final, category.id],
                        }))
                      }
                    >
                      {isFinal ? 'Reopen' : 'Make final'}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="bonus-lock">
        {p.locked ? (
          <button
            onClick={() =>
              window.confirm('Unlock everyone’s predictions so they can be changed?') &&
              change((c) => ({ ...c, locked: false, final: [] }))
            }
          >
            🔒 Predictions locked
          </button>
        ) : (
          <button
            className="primary"
            disabled={!allGuessed(p)}
            onClick={() => window.confirm('Lock in all predictions?') && change((c) => ({ ...c, locked: true }))}
          >
            Lock in predictions
          </button>
        )}
        {!p.locked && !allGuessed(p) && <small>Everyone fills in all five first.</small>}
      </div>
    </section>
  );
}
