// Polite, batched access to the Wikipedia API (no key needed).
const API = 'https://en.wikipedia.org/w/api.php';

export async function api(params) {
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
export async function pages(titles, params) {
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

