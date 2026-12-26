// Where the draft is saved. With Firebase keys, everyone shares one live draft.
// Without them (local development), it is saved in this browser only.
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { collection, deleteDoc, doc, getFirestore, onSnapshot, runTransaction, setDoc } from 'firebase/firestore';
import { EMPTY_DRAFT, type DraftState } from './logic';

export interface Store {
  shared: boolean;
  subscribe(next: (state: DraftState) => void, fail: (e: Error) => void): () => void;
  update(change: (state: DraftState) => DraftState): Promise<void>;
  /** Hand-uploaded posters, by movie id. Kept apart from the draft, so a reset keeps them. */
  subscribePosters(next: (posters: Record<string, string>) => void, fail: (e: Error) => void): () => void;
  /** Saves an uploaded poster, or removes it when null. */
  setPoster(movieId: string, image: string | null): Promise<void>;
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

  // One document per poster: together they would outgrow a single document.
  const posterRef = (id: string) => doc(ref.firestore, 'drafts2027', `poster-${id}`);

  return {
    shared: true,
    subscribePosters(next, fail) {
      let stop = () => {};
      let cancelled = false;
      ready.then(() => {
        if (cancelled) return;
        stop = onSnapshot(
          collection(ref.firestore, 'drafts2027'),
          (snap) =>
            next(
              Object.fromEntries(
                snap.docs.filter((d) => d.id.startsWith('poster-')).map((d) => [d.id.slice(7), d.data().image as string]),
              ),
            ),
          fail,
        );
      }, fail);
      return () => {
        cancelled = true;
        stop();
      };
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
        stop = onSnapshot(ref, (snap) => next({ ...EMPTY_DRAFT, ...(snap.data() as Partial<DraftState>) }), fail);
      }, fail);
      return () => {
        cancelled = true;
        stop();
      };
    },
    async update(change) {
      await ready;
      await runTransaction(ref.firestore, async (tx) => {
        const current = { ...EMPTY_DRAFT, ...((await tx.get(ref)).data() as Partial<DraftState>) };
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
      return { ...EMPTY_DRAFT, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
    } catch {
      return EMPTY_DRAFT;
    }
  };
  const listeners = new Set<(s: DraftState) => void>();
  window.addEventListener('storage', () => listeners.forEach((l) => l(read())));

  const POSTERS = 'draft2027-posters';
  const readPosters = (): Record<string, string> => JSON.parse(localStorage.getItem(POSTERS) ?? '{}');
  const posterListeners = new Set<(p: Record<string, string>) => void>();

  return {
    shared: false,
    subscribePosters(next) {
      posterListeners.add(next);
      next(readPosters());
      return () => posterListeners.delete(next);
    },
    async setPoster(movieId, image) {
      const posters = readPosters();
      if (image) posters[movieId] = image;
      else delete posters[movieId];
      localStorage.setItem(POSTERS, JSON.stringify(posters));
      posterListeners.forEach((l) => l(posters));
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
