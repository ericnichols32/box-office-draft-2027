/**
 * Builds src/data/movies.json: the ~100 most anticipated 2027 releases.
 *
 * Source is Wikipedia's "List of American films of 2027" (no API key). Nobody
 * publishes an "anticipated" ranking, so films are ranked by how often their
 * article was read over the last 60 days. Streaming-only titles are dropped:
 * they have no box office.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { parseMoneyMillions } from './wikipedia-figures.mjs';

const API = 'https://en.wikipedia.org/w/api.php';
const LIMIT = 100;
const STREAMERS = /\[\[(Netflix|Amazon Prime Video|Prime Video|Apple TV\+?|Hulu|Disney\+|Peacock|HBO Max|Max|Paramount\+|Tubi)\b/i;
const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];

async function api(params) {
  for (let attempt = 1; ; attempt++) {
    await new Promise((r) => setTimeout(r, 3000));
    const res = await fetch(`${API}?${new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...params })}`, {
      headers: { 'User-Agent': 'box-office-draft/2.0' },
    });
    if (res.ok) {
      const body = await res.json();
      if (body.error?.code !== 'maxlag') return body;
    } else if (res.status !== 429 && res.status !== 503) {
      throw new Error(`Wikipedia ${res.status}`);
    }
    if (attempt === 6) throw new Error('Wikipedia is still rate limiting; try again later');
    const wait = Number(res.headers.get('retry-after')) || 30 * attempt;
    console.error(`rate limited, waiting ${wait}s`);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
}

/** Batched page query following continuations; returns pages keyed by requested title. */
async function pages(titles, params) {
  const out = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const merged = {};
    const alias = {};
    let cont = {};
    do {
      const j = await api({ action: 'query', redirects: '1', titles: batch.join('|'), ...params, ...cont });
      for (const n of [...(j.query.normalized ?? []), ...(j.query.redirects ?? [])]) alias[n.from] = n.to;
      for (const p of j.query.pages) {
        const prev = merged[p.title] ?? {};
        merged[p.title] = { ...prev, ...p, pageviews: { ...prev.pageviews, ...p.pageviews } };
      }
      cont = j.continue;
    } while (cont);
    for (const t of batch) {
      let name = t;
      while (alias[name]) name = alias[name];
      out.set(t, merged[name]);
    }
  }
  return out;
}

const list = (await api({ action: 'parse', page: 'List of American films of 2027', prop: 'wikitext' })).parse.wikitext;
const text = list.replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '');

const films = [];
let month = 0;
let day = 0;
for (const row of text.split(/\n\|-/)) {
  const m = row.match(/aria-label="(\w+)"/);
  if (m && MONTHS.includes(m[1].toLowerCase())) month = MONTHS.indexOf(m[1].toLowerCase()) + 1;
  const d = row.match(/'''(\d{1,2})'''/);
  if (d) day = Number(d[1]);
  // Cells are split on "||" or a new line starting with "|"; links are masked
  // first so their own "|" does not split them.
  const links = [];
  const cells = row
    .replace(/\[\[[^\]]*\]\]/g, (l) => `@${links.push(l) - 1}@`)
    .split(/\|\||\n\s*\|/)
    .map((c) => c.replace(/@(\d+)@/g, (_, i) => links[i]).trim());
  const at = cells.findIndex((c) => /^(\|\s*)?(''|\[\[Untitled)/.test(c));
  if (at === -1 || !month || !day || STREAMERS.test(cells[at + 1] ?? '')) continue;
  const cell = cells[at].replace(/^\|\s*/, '');
  const link = cell.match(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/);
  const title = (link ? (link[2] ?? link[1]) : cell)
    .replace(/''/g, '')
    .replace(/ \((?:\d{4} )?film\)$/, '')
    .trim();
  // A link into a section of another page is not this film's own article.
  const article = link && !link[1].includes('#') ? link[1].trim() : null;
  films.push({ article, title, releaseDate: `2027-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` });
}
if (films.length < LIMIT) throw new Error(`Only parsed ${films.length} films; the list layout may have changed`);

const views = await pages(films.flatMap((f) => f.article ?? []), { prop: 'pageviews', pvipdays: '60' });
for (const f of films) f.views = Object.values(views.get(f.article)?.pageviews ?? {}).reduce((a, b) => a + (b ?? 0), 0);
const top = films.sort((a, b) => b.views - a.views).slice(0, LIMIT);

const titles = top.flatMap((f) => f.article ?? []);
const images = await pages(titles, { prop: 'pageimages', piprop: 'thumbnail', pilicense: 'any', pithumbsize: '300', pilimit: '50' });
const content = await pages(titles, { prop: 'revisions', rvprop: 'content', rvslots: 'main' });

const movies = top.map((f) => {
  const poster = images.get(f.article)?.thumbnail?.source?.split('?')[0];
  const wikitext = content.get(f.article)?.revisions?.[0]?.slots?.main?.content ?? '';
  const budget = wikitext.match(/\|\s*budget\s*=([\s\S]*?)(?=\n\s*\||\n\}\})/i);
  return {
    id: (f.article ?? f.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    title: f.title,
    article: f.article,
    releaseDate: f.releaseDate,
    budget: budget ? parseMoneyMillions(budget[1]) : null,
    // Only en-wiki uploads are posters; Commons images are people or logos.
    posterUrl: poster?.includes('/wikipedia/en/') ? poster : null,
  };
});

mkdirSync(new URL('../src/data/', import.meta.url), { recursive: true });
writeFileSync(new URL('../src/data/movies.json', import.meta.url), JSON.stringify(movies, null, 1));
console.log(`parsed ${films.length}, kept ${movies.length}, posters ${movies.filter((m) => m.posterUrl).length}, budgets ${movies.filter((m) => m.budget).length}`);
for (const m of movies) console.log(m.releaseDate.slice(5), m.title, m.budget ?? '', m.posterUrl ? '' : '(no poster)');
