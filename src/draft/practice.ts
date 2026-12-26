// Mock teams for playing around before draft night. They live only in this
// browser and never touch the real draft.
import type { Predictions } from './bonuses';
import type { Player } from './logic';

export interface Practice {
  name: Player | null;
  teams: Partial<Record<Player, string[]>>; // movie ids
  predictions?: Predictions;
}

const KEY = 'draft2027-mock';
const EMPTY: Practice = { name: null, teams: {} };

export function loadPractice(): Practice {
  try {
    return { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return EMPTY;
  }
}

export function savePractice(practice: Practice) {
  try {
    localStorage.setItem(KEY, JSON.stringify(practice));
  } catch {
    // Private browsing can refuse storage; the team then lasts until reload.
  }
}
