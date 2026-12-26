// Where the draft is saved. With Firebase keys, everyone shares one live draft.
// Without them (local development), it is saved in this browser only.
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { collection, deleteDoc, deleteField, doc, getFirestore, onSnapshot, runTransaction, setDoc } from 'firebase/firestore';
import { EMPTY_DRAFT, withCurrentNames, type DraftState } from './logic';
import type { Entered } from './score';

/** Things players add by hand. Kept apart from the draft, so a reset keeps them. */
export interface Extras {
  posters: Record<string, string>;
  figures: Record<string, Entered>;
}

export interface Store {
  shared: boolean;
  subscribe(next: (state: DraftState) => void, fail: (e: Error) => void): () => void;
  update(change: (state: DraftState) => DraftState): Promise<void>;
  subscribeExtras(next: (extras: Extras) => void, fail: (e: Error) => void): () => void;
  /** Saves an uploaded poster, or removes it when null. */
  setPoster(movieId: string, image: string | null): Promise<void>;
  /** Saves a typed-in budget or gross, or clears it when null. */
  setFigure(movieId: string, field: keyof Entered, value: number | null): Promise<void>;
}

const env = import.meta.env;

function firebaseStore(): Store {
  const app = initializeApp({
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    appId: env.VITE_FIREBASE_APP_ID,
  });
  const ref = doc(getFirestore(app), 'drafts2027', 'main');
  // Invisible to players: no name or password, it only keeps strangers' scripts out.
  const ready = signInAnonymously(getAuth(app));

  // One document per poster or typed figure: posters would outgrow a single document.
  const posterRef = (id: string) => doc(ref.firestore, 'drafts2027', `poster-${id}`);

  return {
    shared: true,
    subscribeExtras(next, fail) {
      let stop = () => {};
      let cancelled = false;
      ready.then(() => {
        if (cancelled) return;
        stop = onSnapshot(
          collection(ref.firestore, 'drafts2027'),
          (snap) => {
            const extras: Extras = { posters: {}, figures: {} };
            for (const d of snap.docs) {
              if (d.id.startsWith('poster-')) extras.posters[d.id.slice(7)] = d.data().image as string;
              if (d.id.startsWith('figures-')) extras.figures[d.id.slice(8)] = d.data() as Entered;
            }
            next(extras);
          },
          fail,
        );
      }, fail);
      return () => {
        cancelled = true;
        stop();
      };
    },
    async setFigure(movieId, field, value) {
      await ready;
      await setDoc(doc(ref.firestore, 'drafts2027', `figures-${movieId}`), { [field]: value ?? deleteField() }, { merge: true });
    },
    async setPoster(movieId, image) {
      await ready;
      await (image ? setDoc(posterRef(movieId), { image }) : deleteDoc(posterRef(movieId)));
    },
    subscribe(next, fail) {
      let stop = () => {};
      let cancelled = false;
      ready.then(() => {
        if (cancelled) return;
        stop = onSnapshot(ref, (snap) => next(withCurrentNames({ ...EMPTY_DRAFT, ...(snap.data() as Partial<DraftState>) })), fail);
      }, fail);
      return () => {
        cancelled = true;
        stop();
      };
    },
    async update(change) {
      await ready;
      await runTransaction(ref.firestore, async (tx) => {
        const current = withCurrentNames({ ...EMPTY_DRAFT, ...((await tx.get(ref)).data() as Partial<DraftState>) });
        const next = change(current);
        if (next !== current) tx.set(ref, next);
      });
    },
  };
}

function localStore(): Store {
  const KEY = 'draft2027';
  const read = (): DraftState => {
    try {
      return withCurrentNames({ ...EMPTY_DRAFT, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') });
    } catch {
      return EMPTY_DRAFT;
    }
  };
  const listeners = new Set<(s: DraftState) => void>();
  window.addEventListener('storage', () => listeners.forEach((l) => l(read())));

  const EXTRAS = 'draft2027-extras';
  const readExtras = (): Extras => JSON.parse(localStorage.getItem(EXTRAS) ?? '{"posters":{},"figures":{}}');
  const extraListeners = new Set<(e: Extras) => void>();
  const writeExtras = (change: (e: Extras) => void) => {
    const extras = readExtras();
    change(extras);
    localStorage.setItem(EXTRAS, JSON.stringify(extras));
    extraListeners.forEach((l) => l(extras));
  };

  return {
    shared: false,
    subscribeExtras(next) {
      extraListeners.add(next);
      next(readExtras());
      return () => extraListeners.delete(next);
    },
    async setPoster(movieId, image) {
      writeExtras((e) => {
        if (image) e.posters[movieId] = image;
        else delete e.posters[movieId];
      });
    },
    async setFigure(movieId, field, value) {
      writeExtras((e) => {
        e.figures[movieId] = { ...e.figures[movieId], [field]: value ?? undefined };
      });
    },
    subscribe(next) {
      listeners.add(next);
      next(read());
      return () => listeners.delete(next);
    },
    async update(change) {
      const next = change(read());
      localStorage.setItem(KEY, JSON.stringify(next));
      listeners.forEach((l) => l(next));
    },
  };
}

export const store: Store = env.VITE_FIREBASE_API_KEY ? firebaseStore() : localStore();
