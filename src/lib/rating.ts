/** Local rating + progress model. Everything lives in localStorage; there is no account. */

export type Outcome = 'clean' | 'hinted' | 'revealed' | 'skipped';

export interface Progress {
  version: 1;
  rating: number;
  peak: number;
  solved: number;
  cleanSolves: number;
  revealedCount: number;
  skippedCount: number;
  hintsUsed: number;
  streak: number;
  bestStreak: number;
  /** Last N solved/revealed puzzle ids — never shown again while avoidable. */
  recent: string[];
  /** All ids the user has already finished (capped). */
  seen: string[];
  /** Rating after each finished puzzle (oldest → newest), capped. */
  history: number[];
  updatedAt: number;
}

export const START_RATING = 1200;
export const K_FACTOR = 32;
export const RATING_FLOOR = 400;
export const RATING_CEIL = 4000;
export const RECENT_LIMIT = 300;
export const SEEN_LIMIT = 20000;
export const HISTORY_LIMIT = 60;
export const STORAGE_KEY = 'zugzwang.progress.v1';

export function defaultProgress(): Progress {
  return {
    version: 1,
    rating: START_RATING,
    peak: START_RATING,
    solved: 0,
    cleanSolves: 0,
    revealedCount: 0,
    skippedCount: 0,
    hintsUsed: 0,
    streak: 0,
    bestStreak: 0,
    recent: [],
    seen: [],
    history: [START_RATING],
    updatedAt: 0,
  };
}

/** Probability that `userRating` beats `puzzleRating` (standard Elo expectation). */
export function expectedScore(userRating: number, puzzleRating: number): number {
  return 1 / (1 + Math.pow(10, (puzzleRating - userRating) / 400));
}

/** Score for an outcome. `null` = no rated game (a skip). */
export function scoreForOutcome(outcome: Outcome): number | null {
  switch (outcome) {
    case 'clean':
      return 1;
    case 'hinted':
      return 0.65;
    case 'revealed':
      return 0;
    case 'skipped':
      return null;
  }
}

/** Integer rating change for one puzzle. */
export function ratingChange(userRating: number, puzzleRating: number, outcome: Outcome, k = K_FACTOR): number {
  const score = scoreForOutcome(outcome);
  if (score === null) return 0;
  const expected = expectedScore(userRating, puzzleRating);
  const raw = k * (score - expected);
  let delta = Math.round(raw);
  // A rated game should always move the rating, even against a much weaker puzzle.
  if (delta === 0) delta = raw > 0 ? 1 : raw < 0 ? -1 : 0;
  return delta;
}

export function clampRating(rating: number): number {
  return Math.max(RATING_FLOOR, Math.min(RATING_CEIL, Math.round(rating)));
}

function uniqueStrings(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === 'string');
}

/** Validate/normalise whatever was in storage. Never throws. */
export function normalizeProgress(raw: unknown): Progress {
  const d = defaultProgress();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  if (r.version !== 1) return d;
  const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const rating = clampRating(num(r.rating, d.rating));
  const history = Array.isArray(r.history)
    ? r.history.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)).map(clampRating).slice(-HISTORY_LIMIT)
    : [rating];
  return {
    version: 1,
    rating,
    peak: Math.max(rating, num(r.peak, rating)),
    solved: Math.max(0, Math.floor(num(r.solved, 0))),
    cleanSolves: Math.max(0, Math.floor(num(r.cleanSolves, 0))),
    revealedCount: Math.max(0, Math.floor(num(r.revealedCount, 0))),
    skippedCount: Math.max(0, Math.floor(num(r.skippedCount, 0))),
    hintsUsed: Math.max(0, Math.floor(num(r.hintsUsed, 0))),
    streak: Math.max(0, Math.floor(num(r.streak, 0))),
    bestStreak: Math.max(0, Math.floor(num(r.bestStreak, 0))),
    recent: uniqueStrings(r.recent).slice(-RECENT_LIMIT),
    seen: uniqueStrings(r.seen).slice(-SEEN_LIMIT),
    history: history.length ? history : [rating],
    updatedAt: num(r.updatedAt, 0),
  };
}

export function loadProgress(): Progress {
  try {
    if (typeof localStorage === 'undefined') return defaultProgress();
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultProgress();
    return normalizeProgress(JSON.parse(raw));
  } catch {
    return defaultProgress();
  }
}

export function saveProgress(progress: Progress): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Private mode or full storage: the session still works, it just won't persist.
  }
}

export interface OutcomeArgs {
  puzzleId: string;
  puzzleRating: number;
  outcome: Outcome;
}

/** Pure state transition: progress + one finished/skipped puzzle → next progress + rating delta. */
export function applyOutcome(progress: Progress, args: OutcomeArgs): { progress: Progress; delta: number } {
  const { puzzleId, puzzleRating, outcome } = args;
  const delta = ratingChange(progress.rating, puzzleRating, outcome);
  const rating = clampRating(progress.rating + delta);
  const solvedNow = outcome === 'clean' || outcome === 'hinted';
  const next: Progress = {
    ...progress,
    rating,
    peak: Math.max(progress.peak, rating),
    solved: progress.solved + (solvedNow ? 1 : 0),
    cleanSolves: progress.cleanSolves + (outcome === 'clean' ? 1 : 0),
    revealedCount: progress.revealedCount + (outcome === 'revealed' ? 1 : 0),
    skippedCount: progress.skippedCount + (outcome === 'skipped' ? 1 : 0),
    hintsUsed: progress.hintsUsed + (outcome === 'hinted' ? 1 : 0),
    streak: solvedNow ? progress.streak + 1 : 0,
    bestStreak: solvedNow ? Math.max(progress.bestStreak, progress.streak + 1) : progress.bestStreak,
    recent: [...progress.recent.filter((id) => id !== puzzleId), puzzleId].slice(-RECENT_LIMIT),
    seen: [...progress.seen.filter((id) => id !== puzzleId), puzzleId].slice(-SEEN_LIMIT),
    history: [...progress.history, rating].slice(-HISTORY_LIMIT),
    updatedAt: Date.now(),
  };
  return { progress: next, delta };
}

/** Accuracy as a 0–100 integer: share of finished puzzles that were solved before revealing. */
export function accuracyOf(p: Pick<Progress, 'solved' | 'revealedCount'>): number | null {
  const attempts = p.solved + p.revealedCount;
  if (attempts === 0) return null;
  return Math.round((p.solved / attempts) * 100);
}
