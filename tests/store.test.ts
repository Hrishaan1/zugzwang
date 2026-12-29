import { afterEach, describe, expect, it, vi } from 'vitest';
import { PuzzleStore, type ChunkInfo, type PuzzleManifest } from '../src/lib/store';
import type { Puzzle } from '../src/lib/puzzle';

function fakePuzzle(id: string, rating: number): Puzzle {
  return {
    id,
    fen: '8/8/8/8/8/8/8/K6k w - - 0 1',
    moves: ['a2a3', 'a7a6', 'b2b3', 'b7b6'],
    rating,
    themes: [],
    solverMoves: 2,
    solverColor: 'b',
  };
}

function fakeManifest(chunks: ChunkInfo[]): PuzzleManifest {
  return {
    version: 1,
    source: 'test',
    generatedAt: '2026-01-01T00:00:00Z',
    poolSize: chunks.reduce((a, c) => a + c.n, 0),
    chunkSize: 800,
    minSolverMoves: 2,
    solverMovesHistogram: { '2': chunks.reduce((a, c) => a + c.n, 0) },
    pliesHistogram: { '4': chunks.reduce((a, c) => a + c.n, 0) },
    ratingRange: [Math.min(...chunks.map((c) => c.min)), Math.max(...chunks.map((c) => c.max))],
    chunks,
  };
}

function chunkInfo(puzzles: Puzzle[]): ChunkInfo {
  const ratings = puzzles.map((p) => p.rating);
  return {
    n: puzzles.length,
    avg: Math.round(ratings.reduce((a, b) => a + b, 0) / ratings.length),
    min: Math.min(...ratings),
    max: Math.max(...ratings),
  };
}

/** Store with in-memory chunks and a call log, no network. */
function memoryStore(chunks: Puzzle[][]) {
  const store = new PuzzleStore('/puzzles');
  store.manifest = fakeManifest(chunks.map(chunkInfo));
  const calls: number[] = [];
  store.loadChunk = async (i: number) => {
    calls.push(i);
    if (!chunks[i]) throw new Error('missing chunk');
    return chunks[i];
  };
  return { store, calls };
}

const low = [600, 650, 700, 750].map((r, i) => fakePuzzle(`low-${i}`, r));
const mid = [1180, 1190, 1200, 1210, 1220, 1230].map((r, i) => fakePuzzle(`mid-${i}`, r));
const high = [1850, 1900, 1950, 2000].map((r, i) => fakePuzzle(`high-${i}`, r));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PuzzleStore.init', () => {
  it('fetches and stores the manifest', async () => {
    const manifest = fakeManifest([chunkInfo(mid)]);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(manifest), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const store = new PuzzleStore('/puzzles');
    const m = await store.init();
    expect(fetchMock).toHaveBeenCalledWith('/puzzles/manifest.json', { cache: 'no-cache' });
    expect(m.poolSize).toBe(mid.length);
    expect(store.manifest?.chunks[0].avg).toBe(1205);
  });

  it('throws a clear error when the manifest is missing or malformed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })));
    await expect(new PuzzleStore().init()).rejects.toThrow(/HTTP 404/);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ poolSize: 0 }), { status: 200 })));
    await expect(new PuzzleStore().init()).rejects.toThrow(/malformed/i);
  });
});

describe('PuzzleStore.pick', () => {
  it('picks from the chunk nearest the user rating and the closest puzzle rating', async () => {
    const { store, calls } = memoryStore([low, mid, high]);
    const p = await store.pick({ rating: 1200, seen: [], recent: [], rng: () => 0 });
    expect(calls).toEqual([1]);
    expect(p.id).toBe('mid-2'); // rating 1200 is the closest to 1200
  });

  it('uses chunk URLs with three-digit padding', () => {
    const store = new PuzzleStore('/puzzles');
    expect(store.chunkUrl(0)).toBe('/puzzles/c000.json');
    expect(store.chunkUrl(7)).toBe('/puzzles/c007.json');
    expect(store.chunkUrl(74)).toBe('/puzzles/c074.json');
  });

  it('avoids seen, recent and the current puzzle', async () => {
    const { store } = memoryStore([low, mid, high]);
    const seen = ['mid-2', 'mid-3', 'mid-1'];
    const recent = ['mid-4'];
    const p = await store.pick({ rating: 1200, seen, recent, excludeId: 'mid-2', rng: () => 0 });
    expect(['mid-0', 'mid-5']).toContain(p.id);
    expect(seen).not.toContain(p.id);
    expect(recent).not.toContain(p.id);
  });

  it('randomises between the closest matches', async () => {
    const { store } = memoryStore([low, mid, high]);
    const a = await store.pick({ rating: 1200, seen: [], recent: [], rng: () => 0 });
    // First roll keeps the nearest chunk (0.1 < 0.6); second roll takes the last of the 8 closest.
    const rolls = [0.1, 0.99];
    const b = await store.pick({ rating: 1200, seen: [], recent: [], rng: () => rolls.shift() ?? 0 });
    expect(a.id).toBe('mid-2');
    expect(b.id).toBe('mid-5');
  });

  it('moves to the next nearest chunk when the target chunk is exhausted', async () => {
    const { store, calls } = memoryStore([low, mid, high]);
    const seen = mid.map((p) => p.id);
    const p = await store.pick({ rating: 1205, seen, recent: [], rng: () => 0 });
    expect(p.id.startsWith('low-') || p.id.startsWith('high-')).toBe(true);
    expect(calls).toEqual([1, 0]); // chunk 1 (low) is nearer than chunk 2 (high)
    expect(p.id).toBe('low-3');
  });

  it('recycles solved puzzles when the whole pool has been seen, but never repeats recent ones', async () => {
    const { store } = memoryStore([low, mid, high]);
    const seen = [...low, ...mid, ...high].map((p) => p.id);
    const recent = mid.map((p) => p.id);
    const p = await store.pick({ rating: 1200, seen, recent, rng: () => 0 });
    expect(['low-3', 'high-0']).toContain(p.id);
    expect(recent).not.toContain(p.id);
  });

  it('fails clearly when no puzzle is left', async () => {
    const { store } = memoryStore([low, mid, high]);
    const recent = [...low, ...mid, ...high].map((p) => p.id);
    await expect(store.pick({ rating: 1200, seen: [], recent })).rejects.toThrow(/No puzzle/i);
  });

  it('clamps the target rating to the pool rating range', async () => {
    const { store, calls } = memoryStore([low, mid, high]);
    const highUser = await store.pick({ rating: 9000, seen: [], recent: [], rng: () => 0 });
    const lowUser = await store.pick({ rating: 10, seen: [], recent: [], rng: () => 0 });
    expect(highUser.id).toBe('high-3');
    expect(lowUser.id).toBe('low-0');
    expect(calls).toEqual([2, 0]);
  });

  it('requires init or a manifest', async () => {
    await expect(new PuzzleStore().pick({ rating: 1200, seen: [], recent: [] })).rejects.toThrow(/not initialised/i);
  });
});
