/**
 * The daily job: refreshes budget, worldwide gross, release date and poster for
 * every movie on the draft list. Writes src/data/figures.json.
 *
 * It never edits movies.json, so a drafted movie cannot drop off the list. A
 * value that cannot be read today keeps yesterday's, so a broken edit on
 * Wikipedia cannot wipe a score.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pages } from './wiki.mjs';
import { infoboxField, parseMoneyMillions } from './wikipedia-figures.mjs';

const read = (path, fallback) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback);
const file = (name) => new URL(`../src/data/${name}`, import.meta.url);

/** The US release date from {{Film date}}, else the last one listed, as YYYY-MM-DD. */
export function releaseDate(text) {
  const found = [];
  for (const [, body] of (text ?? '').matchAll(/\{\{\s*Film date\s*\|([^}]*)\}\}/gi)) {
    const parts = body.split('|').map((p) => p.trim());
    for (let i = 0; i + 2 < parts.length; i++) {
      const [y, m, d] = parts.slice(i, i + 3).map(Number);
      if (y > 1900 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        found.push({ iso, us: /united states/i.test(parts[i + 3] ?? '') });
        i += 2;
      }
    }
  }
  return (found.find((f) => f.us) ?? found.at(-1))?.iso ?? null;
}

const movies = read(file('movies.json'), []);
const figures = read(file('figures.json'), {});
const withArticle = movies.filter((m) => m.article);

const content = await pages(withArticle.map((m) => m.article), { prop: 'revisions', rvprop: 'content', rvslots: 'main' });
const images = await pages(withArticle.filter((m) => !m.posterUrl).map((m) => m.article), {
  prop: 'pageimages', piprop: 'thumbnail', pilicense: 'any', pithumbsize: '300', pilimit: '50',
});

const today = new Date().toISOString().slice(0, 10);
let read_ok = 0;
for (const m of withArticle) {
  const wikitext = content.get(m.article)?.revisions?.[0]?.slots?.main?.content;
  if (!wikitext || !/\{\{Infobox film/i.test(wikitext)) continue;
  read_ok++;
  const date = releaseDate(infoboxField(wikitext, 'released'));
  // An article dated before the season is an older film of the same name.
  if (date && date < '2027') continue;
  const known = date ?? m.releaseDate;
  const released = known !== '' && known <= today;
  const poster = images.get(m.article)?.thumbnail?.source?.split('?')[0];
  const next = {
    budget: parseMoneyMillions(infoboxField(wikitext, 'budget')),
    gross: released ? parseMoneyMillions(infoboxField(wikitext, 'gross')) : null,
    releaseDate: date && date !== m.releaseDate ? date : null,
    posterUrl: poster?.includes('/wikipedia/en/') ? poster : null,
  };
  const kept = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== null));
  if (date === m.releaseDate && figures[m.id]) delete figures[m.id].releaseDate;
  if (Object.keys(kept).length) figures[m.id] = { ...figures[m.id], ...kept };
}
if (read_ok < withArticle.length / 2) throw new Error(`Only ${read_ok} of ${withArticle.length} articles readable`);

writeFileSync(file('figures.json'), `${JSON.stringify(figures, null, 1)}\n`);
console.log(`read ${read_ok} articles; ${Object.values(figures).filter((f) => f.gross).length} have a gross`);
