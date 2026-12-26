import { useEffect, useMemo, useState } from 'react';
import { Bonuses } from './Bonuses';
import estimates from './data/estimates.json';
import figures from './data/figures.json';
import movieList from './data/movies.json';
import {
  BUDGET_CAP,
  EMPTY_DRAFT,
  ROUNDS,
  PLAYERS,
  TOTAL_PICKS,
  blockedReason,
  makeBomb,
  makePick,
  missingQuarters,
  pickerAt,
  quarterOf,
  taken,
  undo,
  dropPick,
  emptySlots,
  filled,
  type DraftState,
  type Movie,
  type Player,
} from './draft/logic';
import { mergeMovie, missedMovies, profitOf, pushed, teamScore, type Estimate, type Figure } from './draft/score';
import { store, type Extras } from './draft/store';
import { loadPractice, savePractice, type Practice } from './draft/practice';

const money = (m: number) => (m >= 1000 ? `$${+(m / 1000).toFixed(3)}B` : `$${+m.toFixed(1)}M`);
const shortDate = (d: string) =>
  !d ? 'Date TBA' : new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
/** Today in the viewer's own time zone, as YYYY-MM-DD. */
const today = () => new Date().toLocaleDateString('en-CA');

/** An empty release date means none has been announced. */
const isOut = (m: Movie) => m.releaseDate !== '' && m.releaseDate <= today();
/** Sorts undated films last. */
const dateKey = (m: Movie) => m.releaseDate || '9999';

const signed = (m: number) => `${m < 0 ? '−' : '+'}${money(Math.abs(m))}`;
const budgetKind = (m: Movie) => (m.estimated ? 'estimated' : m.budgetEntered ? 'entered' : 'listed');

function Budget({ movie }: { movie: Movie }) {
  if (movie.budget === null) return <>No budget</>;
  return (
    <span className={`tag ${budgetKind(movie)}`}>
      {money(movie.budget)} {budgetKind(movie)}
    </span>
  );
}

function Poster({ movie }: { movie: Movie }) {
  // Wikipedia renames and removes images, so a saved address can go dead.
  const [dead, setDead] = useState(false);
  return movie.posterUrl && !dead ? (
    <img className="poster" src={movie.posterUrl} alt="" loading="lazy" onError={() => setDead(true)} />
  ) : (
    <div className="poster placeholder">{movie.title}</div>
  );
}

/** Shrinks a chosen picture to poster size so it is small enough to share. */
async function shrink(file: File): Promise<string> {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 300 / image.width, 450 / image.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

function PosterTools({ movie, uploaded }: { movie: Movie; uploaded: boolean }) {
  const save = async (file: File | undefined) => {
    if (!file) return;
    try {
      await store.setPoster(movie.id, await shrink(file));
    } catch {
      window.alert('That picture could not be saved. Try a JPG or PNG.');
    }
  };
  return (
    <div className="poster-tools">
      <label title="Upload a poster">
        ✎
        <input
          type="file"
          accept="image/*"
          aria-label={`Upload a poster for ${movie.title}`}
          onChange={(e) => {
            void save(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </label>
      {uploaded && (
        <button
          title="Remove the uploaded poster"
          onClick={() => window.confirm(`Remove the uploaded poster for ${movie.title}?`) && void store.setPoster(movie.id, null)}
        >
          ✕
        </button>
      )}
    </div>
  );
}

function OrderSetup({ onStart }: { onStart: (order: Player[]) => void }) {
  const [order, setOrder] = useState<Player[]>([]);
  return (
    <section className="panel">
      <h2>Enter the draft order</h2>
      <p>Tap the names from first pick to last.</p>
      <div className="row">
        {PLAYERS.map((p) => (
          <button key={p} disabled={order.includes(p)} onClick={() => setOrder([...order, p])}>
            {order.includes(p) ? `${order.indexOf(p) + 1}. ` : ''}
            {p}
          </button>
        ))}
      </div>
      <div className="row">
        <button className="primary" disabled={order.length < PLAYERS.length} onClick={() => onStart(order)}>
          Start draft
        </button>
        <button disabled={!order.length} onClick={() => setOrder([])}>
          Clear
        </button>
      </div>
    </section>
  );
}

function AddMovie({ onAdd }: { onAdd: (movie: Movie) => void }) {
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [budget, setBudget] = useState('');
  return (
    <details className="panel">
      <summary>Add a movie that is not listed</summary>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          onAdd({
            id: `added-${Date.now()}`,
            title: title.trim(),
            releaseDate: date,
            budget: budget ? Number(budget) : null,
            estimated: true,
            basis: 'Typed in by hand',
            posterUrl: null,
          });
          setTitle('');
          setDate('');
          setBudget('');
        }}
      >
        <input required placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <input required type="date" min="2027-01-01" max="2027-12-31" value={date} onChange={(e) => setDate(e.target.value)} />
        <input type="number" min="0" step="any" placeholder="Budget in $M (optional)" value={budget} onChange={(e) => setBudget(e.target.value)} />
        <button type="submit">Add</button>
      </form>
    </details>
  );
}

const SORTS = { release: 'Release Date', budget: 'Budget', gross: 'Gross', profit: 'Profit' } as const;
type SortKey = keyof typeof SORTS;

/** Lets a player fill in a number nobody has published. */
function editFigure(movie: Movie, field: 'budget' | 'gross') {
  const label = field === 'budget' ? 'Budget' : 'Worldwide gross';
  const answer = window.prompt(`${label} for ${movie.title}, in millions of dollars. Leave blank to clear.`, '');
  if (answer === null) return;
  const value = answer.trim() === '' ? null : Number(answer.replace(/[$,M\s]/gi, ''));
  if (value !== null && !(value >= 0)) return window.alert('Enter a number, such as 125 for $125M.');
  void store.setFigure(movie.id, field, value);
}

interface TeamProps {
  player: Player;
  state: DraftState;
  movies: Map<string, Movie>;
  posters: Record<string, string>;
  active: boolean;
  leading: boolean;
  /** Narrow cards while picking; the full season layout once the draft is over. */
  compact: boolean;
  sort: SortKey;
  /** Set only while this player may drop a movie. */
  onDrop?: (movie: Movie) => void;
  /** A line under the budget. */
  note?: string;
}

interface RowProps {
  movie: Movie;
  poster: string | undefined;
  from?: Player;
  compact: boolean;
  onDrop?: (movie: Movie) => void;
}

function Row({ movie, poster, from, compact, onDrop }: RowProps) {
  return (
    <div className="movie-row">
      <div className="movie-poster-col">
        <div className="movie-poster-wrap">
          <Poster key={poster ?? movie.posterUrl} movie={poster ? { ...movie, posterUrl: poster } : movie} />
        </div>
        {from && <span className="bomb-emoji">💣</span>}
      </div>
      <div className="movie-info">
        <div className="movie-title">{movie.title}</div>
        <div className="movie-date">
          {shortDate(movie.releaseDate)}
          {from && ` · from ${from}`}
          {pushed(movie) && ' · moved out of 2027'}
          {compact && (
            <>
              {' · '}
              <Budget movie={movie} />
            </>
          )}
        </div>
      </div>
      {!compact && <Figures movie={movie} />}
      {onDrop && (
        <button className="drop-pick" title="Drop this movie" aria-label={`Drop ${movie.title}`} onClick={() => onDrop(movie)}>
          ✕
        </button>
      )}
    </div>
  );
}

function Figures({ movie }: { movie: Movie }) {
  const profit = profitOf(movie);
  const canEditBudget = movie.estimated || movie.budgetEntered || movie.budget === null;
  const canEditGross = movie.grossEntered || (movie.gross == null && isOut(movie));
  return (
    <div className="movie-figures">
      <div className="movie-stat">
        <span className="stat-label">Budget</span>
        {canEditBudget ? (
          <button className="stat-value editable" title="Enter the budget" onClick={() => editFigure(movie, 'budget')}>
            {movie.budget === null ? 'add' : money(movie.budget)}
          </button>
        ) : (
          <span className="stat-value">{money(movie.budget!)}</span>
        )}
        {movie.budget !== null && <span className={`tag ${budgetKind(movie)}`}>{budgetKind(movie)}</span>}
      </div>
      <div className="movie-stat">
        <span className="stat-label">Gross</span>
        {canEditGross ? (
          <button className="stat-value editable" title="Enter the gross" onClick={() => editFigure(movie, 'gross')}>
            {movie.gross == null ? 'add' : money(movie.gross)}
          </button>
        ) : (
          <span className="stat-value">{movie.gross == null ? '—' : money(movie.gross)}</span>
        )}
        {movie.grossEntered && <span className="tag entered">entered</span>}
      </div>
      <div className="movie-stat">
        <span className="stat-label">Profit</span>
        <span className={`stat-value ${profit === null ? '' : profit < 0 ? 'profit-negative' : 'profit-positive'}`}>
          {profit === null ? '—' : signed(profit)}
        </span>
      </div>
    </div>
  );
}

function Missed({ movies, posters }: { movies: Movie[]; posters: Record<string, string> }) {
  if (!movies.length) return null;
  return (
    <section className="missed-section">
      <div className="missed-header">
        <h2 className="missed-title">Top Missed Movies</h2>
        <div className="missed-subtitle">The most profitable movies on the list that nobody took</div>
      </div>
      <div className="missed-list">
        {movies.map((m, i) => (
          <div className="movie-row" key={m.id}>
            <div className="movie-rank">{i + 1}</div>
            <div className="movie-poster-col">
              <div className="movie-poster-wrap">
                <Poster key={posters[m.id] ?? m.posterUrl} movie={posters[m.id] ? { ...m, posterUrl: posters[m.id] } : m} />
              </div>
            </div>
            <div className="movie-info">
              <div className="movie-title">{m.title}</div>
              <div className="movie-date">{shortDate(m.releaseDate)}</div>
            </div>
            <Figures movie={m} />
          </div>
        ))}
      </div>
    </section>
  );
}

const EDIT_KEY = 'draft2027-edit';

/** Opening the site with ?edit turns on poster editing for this browser only; ?edit=off ends it. */
function readEditing() {
  const asked = new URLSearchParams(window.location.search).get('edit');
  try {
    if (asked === 'off') localStorage.removeItem(EDIT_KEY);
    else if (asked !== null) localStorage.setItem(EDIT_KEY, '1');
    return localStorage.getItem(EDIT_KEY) === '1';
  } catch {
    return asked !== null && asked !== 'off';
  }
}

function Team({ player, state, movies, posters, active, leading, compact, sort, onDrop, note }: TeamProps) {
  const score = teamScore(state, movies, player);
  const missing = missingQuarters(score.roster);
  const value = (m: Movie) => (sort === 'budget' ? m.budget : sort === 'gross' ? m.gross : profitOf(m)) ?? -Infinity;
  const rows = [...score.rows].sort((a, b) =>
    sort === 'release' ? dateKey(a.movie).localeCompare(dateKey(b.movie)) : value(b.movie) - value(a.movie) || 0,
  );
  const released = rows.filter((r) => isOut(r.movie)).length;

  return (
    <div className={`player-column ${active || leading ? 'leading' : ''}`}>
      <div className="player-header">
        <h2 className="player-name">
          {player}
          {leading && ' 👑'}
        </h2>
        {!compact && <div className="player-total">{score.total < 0 ? '−' : ''}{money(Math.abs(score.total))}</div>}
        <div className="player-capsules">
          {!compact && (
            <span className="player-released-capsule">
              {released}/{rows.length} released
            </span>
          )}
          {[1, 2, 3, 4].map((q) => (
            <span key={q} className={`chip ${missing.includes(q) ? '' : 'done'}`}>
              Q{q}
              {missing.includes(q) ? '' : ' ✓'}
            </span>
          ))}
        </div>
        <div className={score.budget > BUDGET_CAP ? 'spend over' : 'spend'}>
          {money(score.budget)} of {money(BUDGET_CAP)} budget
          {score.percent > 0 && ` · −${score.percent}% of profit`}
          {score.penalty > 0 && ` (${signed(-score.penalty)})`}
          {score.bonus > 0 && <small>includes {money(score.bonus)} in prediction bonuses</small>}
          {note && <small>{note}</small>}
        </div>
      </div>

      <div className="movies-list">
        {rows.map((r) => (
          <Row key={r.movie.id} movie={r.movie} poster={posters[r.movie.id]} from={r.from} compact={compact} onDrop={onDrop} />
        ))}
      </div>

      {!compact && (
        <div className="column-totals">
          <span className="column-totals-label">Totals</span>
          <div className="movie-figures">
            <div className="movie-stat">
              <span className="stat-label">Budget</span>
              <span className="stat-value">{money(score.budget)}</span>
            </div>
            <div className="movie-stat">
              <span className="stat-label">Gross</span>
              <span className="stat-value">{money(score.gross)}</span>
            </div>
            <div className="movie-stat">
              <span className="stat-label">Profit</span>
              <span className={`stat-value ${score.profit < 0 ? 'profit-negative' : 'profit-positive'}`}>{signed(score.profit)}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [state, setState] = useState<DraftState | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [quarter, setQuarter] = useState(0);
  const [sort, setSort] = useState<'popular' | 'date'>('popular');
  const [choice, setChoice] = useState<string | null>(null);
  const [teamSort, setTeamSort] = useState<SortKey>('release');

  const [extras, setExtras] = useState<Extras>({ posters: {}, figures: {} });
  const { posters } = extras;
  const [mock, setMock] = useState(loadPractice);
  const [settingUp, setSettingUp] = useState(false);
  const [editing, setEditing] = useState(readEditing);
  const stopEditing = () => {
    try {
      localStorage.removeItem(EDIT_KEY);
    } catch {
      // Nothing was stored.
    }
    // Otherwise a reload of the ?edit address would turn it straight back on.
    window.history.replaceState(null, '', window.location.pathname);
    setEditing(false);
  };

  useEffect(() => savePractice(mock), [mock]);
  useEffect(() => store.subscribe(setState, (e) => setError(e.message)), []);
  useEffect(() => store.subscribeExtras(setExtras, (e) => setError(e.message)), []);

  const movies = useMemo(() => {
    const guesses = estimates as Record<string, Estimate | undefined>;
    const daily = figures as Record<string, Figure | undefined>;
    return new Map(
      [...(movieList as Movie[]), ...(state?.added ?? [])].map((m) => [
        m.id,
        mergeMovie(m, guesses[m.id], daily[m.id], extras.figures[m.id]),
      ]),
    );
  }, [state?.added, extras.figures]);

  if (error) return <p className="panel">Could not reach the draft: {error}</p>;
  if (!state) return <p className="panel">Loading the draft…</p>;

  const save = (change: (s: DraftState) => DraftState) => {
    setChoice(null);
    store.update(change).catch((e: Error) => setError(e.message));
  };

  const { order, picks, bombs } = state;
  const drafting = !!order && picks.length < TOTAL_PICKS;
  const owed = emptySlots(state).length;
  const bombTurn = bombs?.find((b) => b.movieId === null);
  const picker = drafting ? pickerAt(order, picks.length) : bombTurn?.from;
  // Until the real draft order is entered, everyone plays with a mock team.
  const practising = !order && !settingUp && !editing;
  const editMock = (change: (m: Practice) => Practice) => setMock(change);
  const name = mock.name;
  const mockIds = (name ? (mock.teams[name] ?? []) : []).filter((id) => movies.has(id));
  const mockState: DraftState = {
    ...EMPTY_DRAFT,
    order: name ? [name] : null,
    picks: mockIds,
    added: state.added,
    predictions: mock.predictions,
  };
  const setTeam = (ids: string[]) => name && editMock((m) => ({ ...m, teams: { ...m.teams, [name]: ids } }));
  const mockBlocked = (m: Movie) =>
    !name ? 'Select your name first' : mockIds.length >= ROUNDS ? 'Your team is full' : blockedReason(mockState, movies, m);
  const used = practising ? new Set(mockIds) : taken(state);
  const totals = order ? order.map((p) => teamScore(state, movies, p).total) : [];
  const best = Math.max(...totals);
  // Nobody wears the crown until there is something to lead with.
  const leader = !picker && totals.filter((t) => t === best).length === 1 ? order?.[totals.indexOf(best)] : undefined;

  const shown = [...movies.values()]
    .filter((m) => !used.has(m.id))
    .filter((m) => !quarter || quarterOf(m) === quarter)
    .filter((m) => m.title.toLowerCase().includes(search.toLowerCase()));
  if (sort === 'date') shown.sort((a, b) => dateKey(a).localeCompare(dateKey(b)));

  const chosen = choice && !used.has(choice) ? movies.get(choice) : undefined;
  const confirm = () => {
    if (!chosen) return;
    const count = filled(picks);
    save((s) => (drafting ? makePick(s, movies, chosen.id, count) : makeBomb(s, chosen.id, picker!)));
  };

  return (
    <>
    <header className="app-header">
      <div className="header-content">
        <div className="header-subtitle">2027 Season</div>
        <h1 className="header-title">Box Office Draft</h1>
        <div className="header-tagline">{PLAYERS.join(' vs ')} — May the best picks win</div>
      </div>
    </header>
    <main>
      {!store.shared && <p className="warning">Local test copy: nothing here reaches the live site.</p>}

      {!order && editing && !settingUp && (
        <section className="panel practice">
          <p>
            <strong>Poster editing.</strong> Only your browser sees this. Use ✎ on a movie to upload its poster.
          </p>
          <button onClick={stopEditing}>Back to practice</button>
        </section>
      )}

      {practising && (
        <>
          <section className="panel practice">
            <p>
              <strong>Practice mode.</strong> Select your name, then browse and pick from the movies below to create your mock movie
              team for the year
            </p>
            <div className="row">
              {PLAYERS.map((p) => (
                <button key={p} className={p === name ? 'primary' : ''} aria-pressed={p === name} onClick={() => editMock((m) => ({ ...m, name: p }))}>
                  {p}
                </button>
              ))}
            </div>
          </section>
          {name && (
            <section className="columns compact mock">
              <Team
                player={name}
                state={mockState}
                movies={movies}
                posters={posters}
                active
                leading={false}
                compact
                sort="release"
                note={`${mockIds.length} of ${ROUNDS} picked`}
                onDrop={(dropped) => setTeam(mockIds.filter((id) => id !== dropped.id))}
              />
            </section>
          )}
        </>
      )}

      {!order && settingUp && (
        <>
          <OrderSetup onStart={(o) => save((s) => (s.order ? s : { ...s, order: o }))} />
          <button onClick={() => setSettingUp(false)}>Back to practice</button>
        </>
      )}

      {order && (
        <div className="turn">
          <div>
            {drafting ? (
              <>
                <small>
                  Round {Math.floor(picks.length / order.length) + 1} · Pick {picks.length + 1} of {TOTAL_PICKS}
                </small>
                <strong>{picker} is picking</strong>
                {owed > 0 && <small className="owed">{owed + 1} movies to pick this turn</small>}
                {picks.length + 1 < TOTAL_PICKS && <small>Next: {pickerAt(order, picks.length + 1)}</small>}
              </>
            ) : bombTurn ? (
              <>
                <small>💣 Bomb round</small>
                <strong>
                  {bombTurn.from} is bombing {bombTurn.to}
                </strong>
                <small>Order: {bombs!.map((b) => `${b.from} → ${b.to}`).join(', ')}</small>
              </>
            ) : (
              <strong>The draft is complete</strong>
            )}
          </div>
          <button onClick={() => window.confirm('Undo the last step?') && save(undo)}>Undo</button>
        </div>
      )}

      {order && (
        <>
          <div className="sort-bar" role="group" aria-label="Sort picks by">
            <span className="sort-bar-label">Sort by</span>
            {(Object.keys(SORTS) as SortKey[]).map((key) => (
              <button key={key} className={`sort-option ${teamSort === key ? 'active' : ''}`} onClick={() => setTeamSort(key)}>
                {SORTS[key]}
              </button>
            ))}
          </div>
          <section className={picker ? 'columns compact' : 'columns'}>
            {order.map((p) => (
              <Team key={p} player={p} state={state} movies={movies} posters={posters} active={p === picker} leading={p === leader} compact={!!picker} sort={teamSort} onDrop={
                drafting && p === picker
                  ? (m) =>
                      window.confirm(`Drop ${m.title}? Anyone can draft it, and ${p} picks a replacement this turn.`) &&
                      save((s) => dropPick(s, m.id, p))
                  : undefined
              } />
            ))}
          </section>
        </>
      )}

      {order && !picker && <Bonuses state={state} movies={movies} save={save} />}

      {order && !picker && <Missed movies={missedMovies(state, movies)} posters={posters} />}

      {(!order || picker) && (
        <>
          <div className="row filters">
            <input placeholder="Search movies" value={search} onChange={(e) => setSearch(e.target.value)} />
            <select value={quarter} onChange={(e) => setQuarter(Number(e.target.value))}>
              <option value={0}>All quarters</option>
              {[1, 2, 3, 4].map((q) => (
                <option key={q} value={q}>
                  Q{q}
                </option>
              ))}
            </select>
            <select value={sort} onChange={(e) => setSort(e.target.value as 'popular' | 'date')}>
              <option value="popular">Most anticipated</option>
              <option value="date">Release date</option>
            </select>
          </div>
          <p className="legend">
            <span className="tag listed">listed</span> is a published budget. <span className="tag estimated">estimated</span> is our best
            guess and will be replaced when the real figure comes out.
          </p>
          <section className="movies">
            {shown.map((m) => {
              const reason = practising ? mockBlocked(m) : drafting ? blockedReason(state, movies, m) : null;
              return (
                <div key={m.id} className="card">
                {!practising && <PosterTools movie={m} uploaded={m.id in posters} />}
                <button className="movie" disabled={(!picker && !practising) || !!reason} title={reason ?? ''} onClick={() => (practising ? setTeam([...mockIds, m.id]) : setChoice(m.id))}>
                  <Poster key={posters[m.id] ?? m.posterUrl} movie={posters[m.id] ? { ...m, posterUrl: posters[m.id] } : m} />
                  <strong>{m.title}</strong>
                  <small>
                    {shortDate(m.releaseDate)} · <Budget movie={m} />
                  </small>
                </button>
                </div>
              );
            })}
          </section>
          {practising ? (
            // Practice guesses stay in this browser, away from the real ones.
            <Bonuses
              state={mockState}
              movies={movies}
              save={(change) => editMock((m) => ({ ...m, predictions: change({ ...EMPTY_DRAFT, predictions: m.predictions }).predictions }))}
            />
          ) : (
            <>
              <AddMovie onAdd={(m) => save((s) => ({ ...s, added: [...s.added, m] }))} />
              <Bonuses state={state} movies={movies} save={save} />
            </>
          )}
          {practising && (
            <button className="reset" onClick={() => window.confirm('Leave practice and set up the real draft?') && setSettingUp(true)}>
              Draft night: enter the draft order
            </button>
          )}
        </>
      )}

      {order && (
        <button
          className="reset"
          onClick={() => window.confirm('Erase the whole draft for everyone? This cannot be undone.') && (setSettingUp(false), save(() => EMPTY_DRAFT))}
        >
          Reset draft
        </button>
      )}

      {chosen && picker && (
        <div className="confirm">
          <span>
            {drafting ? `${picker} drafts` : `${picker} bombs ${bombTurn!.to} with`} <strong>{chosen.title}</strong>
            <small>
              <Budget movie={chosen} /> {chosen.basis}
            </small>
          </span>
          <button className="primary" onClick={confirm}>
            Confirm
          </button>
          <button onClick={() => setChoice(null)}>Cancel</button>
        </div>
      )}
    </main>
    <footer className="app-footer">
      Profit = Worldwide Gross − (2.5 × Production Budget) | Prediction Bonuses worth $100M each | Every $10M over $1B costs 1% of
      profit | Figures refreshed daily | Posters via Wikipedia
    </footer>
    </>
  );
}
