# Box Office Draft 2027

Live four-player draft. `npm run dev` to run, `npm test` for the draft rules,
`npm run movies` to rebuild the movie list. Database rules are in `firestore.rules`
(a Firebase project shared with another app; publish from the Firebase console).

A daily GitHub job (`scripts/update-figures.mjs`) refreshes `src/data/figures.json`,
so `git pull --rebase` before pushing. Do not run `npm run movies` after the draft:
rebuilding the list could drop a drafted movie.
