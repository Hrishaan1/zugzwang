import { describe, expect, it } from 'vitest';
import {
  accuracyOf,
  applyOutcome,
  defaultProgress,
  expectedScore,
  K_FACTOR,
  normalizeProgress,
  ratingChange,
  RECENT_LIMIT,
  scoreForOutcome,
  START_RATING,
} from '../src/lib/rating';

describe('Elo-style rating', () => {
  it('starts at 1200 and computes standard expectations', () => {
    expect(defaultProgress().rating).toBe(START_RATING);
    expect(expectedScore(1200, 1200)).toBeCloseTo(0.5, 6);
    expect(expectedScore(1600, 1200)).toBeGreaterThan(0.9);
    expect(expectedScore(1200, 1600)).toBeLessThan(0.1);
  });

  it('rewards a clean solve against an equal puzzle by K/2', () => {
    expect(ratingChange(1200, 1200, 'clean')).toBe(K_FACTOR / 2);
    expect(ratingChange(1200, 1200, 'revealed')).toBe(-(K_FACTOR / 2));
  });

  it('gives less for a hinted solve and nothing for a skip', () => {
    expect(scoreForOutcome('clean')).toBe(1);
    expect(scoreForOutcome('hinted')).toBe(0.65);
    expect(scoreForOutcome('revealed')).toBe(0);
    expect(scoreForOutcome('skipped')).toBeNull();
    const clean = ratingChange(1500, 1500, 'clean');
    const hinted = ratingChange(1500, 1500, 'hinted');
    expect(hinted).toBeGreaterThan(0);
    expect(hinted).toBeLessThan(clean);
    expect(ratingChange(1500, 1500, 'skipped')).toBe(0);
  });

  it('always moves the rating on a rated outcome', () => {
    // Huge rating gap: rounding to zero is not allowed.
    expect(ratingChange(2400, 800, 'revealed')).toBeLessThanOrEqual(-1);
    expect(ratingChange(800, 2400, 'clean')).toBeGreaterThanOrEqual(1);
  });

  it('rewards upset wins more than expected wins', () => {
    const upset = ratingChange(1200, 1700, 'clean');
    const expectedWin = ratingChange(1200, 800, 'clean');
    expect(upset).toBeGreaterThan(expectedWin);
    expect(upset).toBeGreaterThan(20);
  });
});

describe('applyOutcome', () => {
  it('tracks solved count, streak, recent, seen and history', () => {
    let p = defaultProgress();
    const first = applyOutcome(p, { puzzleId: 'aaa', puzzleRating: 1200, outcome: 'clean' });
    p = first.progress;
    expect(first.delta).toBe(16);
    expect(p.rating).toBe(1216);
    expect(p.solved).toBe(1);
    expect(p.cleanSolves).toBe(1);
    expect(p.streak).toBe(1);
    expect(p.bestStreak).toBe(1);
    expect(p.recent).toEqual(['aaa']);
    expect(p.seen).toEqual(['aaa']);
    expect(p.history).toEqual([1200, 1216]);

    p = applyOutcome(p, { puzzleId: 'bbb', puzzleRating: 1200, outcome: 'hinted' }).progress;
    expect(p.solved).toBe(2);
    expect(p.cleanSolves).toBe(1);
    expect(p.hintsUsed).toBe(1);
    expect(p.streak).toBe(2);
    expect(p.bestStreak).toBe(2);

    p = applyOutcome(p, { puzzleId: 'ccc', puzzleRating: 1200, outcome: 'revealed' }).progress;
    expect(p.solved).toBe(2);
    expect(p.revealedCount).toBe(1);
    expect(p.streak).toBe(0);
    expect(p.bestStreak).toBe(2);

    p = applyOutcome(p, { puzzleId: 'ddd', puzzleRating: 1200, outcome: 'skipped' }).progress;
    expect(p.solved).toBe(2);
    expect(p.skippedCount).toBe(1);
    expect(p.streak).toBe(0);
    expect(p.recent).toEqual(['aaa', 'bbb', 'ccc', 'ddd']);
  });

  it('never drops below the rating floor and keeps the peak', () => {
    let p = { ...defaultProgress(), rating: 400, peak: 400 };
    p = applyOutcome(p, { puzzleId: 'x', puzzleRating: 2500, outcome: 'revealed' }).progress;
    expect(p.rating).toBe(400); // floor holds
    expect(p.peak).toBe(400);
    p = { ...p, rating: 405, peak: 405 };
    expect(applyOutcome(p, { puzzleId: 'y', puzzleRating: 2500, outcome: 'revealed' }).delta).toBe(-1);
  });

  it('does not list the same puzzle twice in recent or seen', () => {
    let p = defaultProgress();
    p = applyOutcome(p, { puzzleId: 'dup', puzzleRating: 1200, outcome: 'clean' }).progress;
    p = applyOutcome(p, { puzzleId: 'dup', puzzleRating: 1200, outcome: 'clean' }).progress;
    expect(p.recent).toEqual(['dup']);
    expect(p.seen).toEqual(['dup']);
  });

  it('caps the recent list', () => {
    let p = defaultProgress();
    for (let i = 0; i < RECENT_LIMIT + 25; i++) {
      p = applyOutcome(p, { puzzleId: `id-${i}`, puzzleRating: 1200, outcome: 'clean' }).progress;
    }
    expect(p.recent).toHaveLength(RECENT_LIMIT);
    expect(p.recent[0]).toBe('id-25');
    expect(p.recent[p.recent.length - 1]).toBe(`id-${RECENT_LIMIT + 24}`);
  });
});

describe('normalizeProgress / accuracy', () => {
  it('falls back to a fresh profile for junk input', () => {
    expect(normalizeProgress(null).rating).toBe(START_RATING);
    expect(normalizeProgress('nope').rating).toBe(START_RATING);
    expect(normalizeProgress({ version: 2, rating: 2000 }).rating).toBe(START_RATING);
    expect(normalizeProgress({ version: 1, rating: 'x' }).rating).toBe(START_RATING);
  });

  it('recovers valid fields and clamps nonsense', () => {
    const p = normalizeProgress({
      version: 1,
      rating: 99999,
      peak: 'bad',
      solved: -4,
      streak: 3.9,
      recent: ['a', 5, 'b'],
      seen: 'x',
      history: [1300, 'y', 1400],
      updatedAt: 123,
    });
    expect(p.rating).toBe(4000);
    expect(p.peak).toBe(4000);
    expect(p.solved).toBe(0);
    expect(p.streak).toBe(3);
    expect(p.recent).toEqual(['a', 'b']);
    expect(p.seen).toEqual([]);
    expect(p.history).toEqual([1300, 1400]);
    expect(p.updatedAt).toBe(123);
  });

  it('computes accuracy from solved vs revealed puzzles', () => {
    expect(accuracyOf({ solved: 0, revealedCount: 0 })).toBeNull();
    expect(accuracyOf({ solved: 3, revealedCount: 1 })).toBe(75);
    expect(accuracyOf({ solved: 1, revealedCount: 2 })).toBe(33);
  });
});
