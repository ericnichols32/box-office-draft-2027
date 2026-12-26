import { useEffect, useMemo, useState } from 'react';
import estimates from './data/estimates.json';
import movieList from './data/movies.json';
import {
  BUDGET_CAP,
  EMPTY_DRAFT,
  PLAYERS,
  TOTAL_PICKS,
  blockedReason,
  makeBomb,
  makePick,
  missingQuarters,
  penaltyPercent,
  pickerAt,
  quarterOf,
  rosterOf,
  spent,
  taken,
  undo,
  type DraftState,
  type Movie,
  type Player,
} from './draft/logic';
import { store } from './draft/store';

const money = (m: number) => (m >= 1000 ? `$${+(m / 1000).toFixed(3)}B` : `$${+m.toFixed(1)}M`);
const shortDate = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

// A published budget always wins over our estimate.
const LISTED = (movieList as Movie[]).map((m): Movie => {
  const guess = (estimates as Record<string, { budget: number; basis: string } | undefined>)[m.id];
  return m.budget === null && guess ? { ...m, budget: guess.budget, basis: guess.basis, estimated: true } : m;
});

function Budget({ movie }: { movie: Movie }) {
  if (movie.budget === null) return <>No budget</>;
  return (
    <span className={movie.estimated ? 'tag estimated' : 'tag listed'}>
      {money(movie.budget)} {movie.estimated ? 'estimated' : 'listed'}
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

type SortKey = 'release' | 'budget';

interface TeamProps {
  player: Player;
  state: DraftState;
  movies: Map<string, Movie>;
  posters: Record<string, string>;
  active: boolean;
  /** Narrow cards while picking; the full season layout once the draft is over. */
  compact: boolean;
  sort: SortKey;
}

function Row({ movie, poster, from, compact }: { movie: Movie; poster: string | undefined; from?: Player; compact: boolean }) {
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
          {compact && (
            <>
              {' · '}
              <Budget movie={movie} />
            </>
          )}
        </div>
      </div>
      {!compact && (
        <div className="movie-figures">
          <div className="movie-stat">
            <span className="stat-label">Budget</span>
            <span className="stat-value">{movie.budget === null ? '—' : money(movie.budget)}</span>
            {movie.budget !== null && (
              <span className={movie.estimated ? 'tag estimated' : 'tag listed'}>{movie.estimated ? 'estimated' : 'listed'}</span>
            )}
          </div>
          <div className="movie-stat">
            <span className="stat-label">Gross</span>
            <span className="stat-value">—</span>
          </div>
          <div className="movie-stat">
            <span className="stat-label">Profit</span>
            <span className="stat-value">—</span>
          </div>
        </div>
      )}
    </div>
  );
}

function Team({ player, state, movies, posters, active, compact, sort }: TeamProps) {
  const roster = rosterOf(state, movies, player);
  const total = spent(roster);
  const guessed = spent(roster.filter((m) => m.estimated));
  const bomb = state.bombs?.find((b) => b.to === player && b.movieId);
  const bombMovie = bomb?.movieId ? movies.get(bomb.movieId) : undefined;
  const missing = missingQuarters(roster);

  const rows = [...roster.map((movie) => ({ movie, from: undefined as Player | undefined }))];
  if (bombMovie) rows.push({ movie: bombMovie, from: bomb!.from });
  rows.sort((a, b) =>
    sort === 'budget'
      ? (b.movie.budget ?? 0) - (a.movie.budget ?? 0)
      : a.movie.releaseDate.localeCompare(b.movie.releaseDate),
  );
  const released = rows.filter((r) => new Date(`${r.movie.releaseDate}T00:00:00`) <= new Date()).length;

  return (
    <div className={`player-column ${active ? 'leading' : ''}`}>
      <div className="player-header">
        <h2 className="player-name">{player}</h2>
        {!compact && <div className="player-total">$0M</div>}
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
        <div className={total > BUDGET_CAP ? 'spend over' : 'spend'}>
          {money(total)} of {money(BUDGET_CAP)} budget
          {penaltyPercent(total) > 0 && ` · −${penaltyPercent(total)}% of profit`}
          {guessed > 0 && <small>{money(guessed)} of that is estimated</small>}
        </div>
      </div>

      <div className="movies-list">
        {rows.map((r) => (
          <Row key={r.movie.id} movie={r.movie} poster={posters[r.movie.id]} from={r.from} compact={compact} />
        ))}
      </div>

      {!compact && (
        <div className="column-totals">
          <span className="column-totals-label">Totals</span>
          <div className="movie-figures">
            <div className="movie-stat">
              <span className="stat-label">Budget</span>
              <span className="stat-value">{money(total)}</span>
            </div>
            <div className="movie-stat">
              <span className="stat-label">Gross</span>
              <span className="stat-value">—</span>
            </div>
            <div className="movie-stat">
              <span className="stat-label">Profit</span>
              <span className="stat-value">—</span>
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

  const [posters, setPosters] = useState<Record<string, string>>({});

  useEffect(() => store.subscribe(setState, (e) => setError(e.message)), []);
  useEffect(() => store.subscribePosters(setPosters, (e) => setError(e.message)), []);

  const movies = useMemo(
    () => new Map([...LISTED, ...(state?.added ?? [])].map((m) => [m.id, m])),
    [state?.added],
  );

  if (error) return <p className="panel">Could not reach the draft: {error}</p>;
  if (!state) return <p className="panel">Loading the draft…</p>;

  const save = (change: (s: DraftState) => DraftState) => {
    setChoice(null);
    store.update(change).catch((e: Error) => setError(e.message));
  };

  const { order, picks, bombs } = state;
  const drafting = !!order && picks.length < TOTAL_PICKS;
  const bombTurn = bombs?.find((b) => b.movieId === null);
  const picker = drafting ? pickerAt(order, picks.length) : bombTurn?.from;
  const used = taken(state);

  const shown = [...movies.values()]
    .filter((m) => !used.has(m.id))
    .filter((m) => !quarter || quarterOf(m) === quarter)
    .filter((m) => m.title.toLowerCase().includes(search.toLowerCase()));
  if (sort === 'date') shown.sort((a, b) => a.releaseDate.localeCompare(b.releaseDate));

  const chosen = choice && !used.has(choice) ? movies.get(choice) : undefined;
  const confirm = () => {
    if (!chosen) return;
    const count = picks.length;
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
      {!store.shared && <p className="warning">Practice mode: picks are saved in this browser only.</p>}

      {!order && <OrderSetup onStart={(o) => save((s) => (s.order ? s : { ...s, order: o }))} />}

      {order && (
        <div className="turn">
          <div>
            {drafting ? (
              <>
                <small>
                  Round {Math.floor(picks.length / order.length) + 1} · Pick {picks.length + 1} of {TOTAL_PICKS}
                </small>
                <strong>{picker} is picking</strong>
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
            {(['release', 'budget'] as const).map((key) => (
              <button key={key} className={`sort-option ${teamSort === key ? 'active' : ''}`} onClick={() => setTeamSort(key)}>
                {key === 'release' ? 'Release Date' : 'Budget'}
              </button>
            ))}
          </div>
          <section className={picker ? 'columns compact' : 'columns'}>
            {order.map((p) => (
              <Team key={p} player={p} state={state} movies={movies} posters={posters} active={p === picker} compact={!!picker} sort={teamSort} />
            ))}
          </section>
        </>
      )}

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
              const reason = drafting ? blockedReason(state, movies, m) : null;
              return (
                <div key={m.id} className="card">
                <PosterTools movie={m} uploaded={m.id in posters} />
                <button className="movie" disabled={!picker || !!reason} title={reason ?? ''} onClick={() => setChoice(m.id)}>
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
          <AddMovie onAdd={(m) => save((s) => ({ ...s, added: [...s.added, m] }))} />
        </>
      )}

      {order && (
        <button
          className="reset"
          onClick={() => window.confirm('Erase the whole draft for everyone? This cannot be undone.') && save(() => EMPTY_DRAFT)}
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
      profit | Posters via Wikipedia
    </footer>
    </>
  );
}
