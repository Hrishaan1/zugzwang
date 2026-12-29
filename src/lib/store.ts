import { decodePuzzle, type Puzzle, type RawPuzzle } from './puzzle';

export interface ChunkInfo {
  n: number;
  avg: number;
  min: number;
  max: number;
}

export interface PuzzleManifest {
  version: number;
  name?: string;
  source: string;
  generatedAt: string;
  poolSize: number;
  chunkSize: number;
  minSolverMoves: number;
  solverMovesHistogram: Record<string, number>;
  pliesHistogram: Record<string, number>;
  ratingRange: [number, number];
  chunks: ChunkInfo[];
}

export interface PickOptions {
  /** User rating — the picker aims for puzzles with a similar rating. */
  rating: number;
  seen: Iterable<string>;
  recent: Iterable<string>;
  excludeId?: string;
  rng?: () => number;
}

/**
 * Loads the static puzzle pack lazily (manifest + one chunk at a time) and
 * picks puzzles near the user's rating without repeating recent ones.
 */
export class PuzzleStore {
  manifest: PuzzleManifest | null = null;
  private chunkCache = new Map<number, Promise<Puzzle[]>>();

  constructor(private baseUrl = '/puzzles') {}

  chunkUrl(index: number): string {
    return `${this.baseUrl}/c${String(index).padStart(3, '0')}.json`;
  }

  async init(): Promise<PuzzleManifest> {
    const res = await fetch(`${this.baseUrl}/manifest.json`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`Could not load the puzzle manifest (HTTP ${res.status})`);
    const m = (await res.json()) as PuzzleManifest;
    if (!m || !Array.isArray(m.chunks) || !m.chunks.length || !(m.poolSize > 0)) {
      throw new Error('The puzzle manifest is malformed');
    }
    this.manifest = m;
    return m;
  }

  loadChunk(index: number): Promise<Puzzle[]> {
    const cached = this.chunkCache.get(index);
    if (cached) return cached;
    const p = fetch(this.chunkUrl(index))
      .then((res) => {
        if (!res.ok) throw new Error(`Could not load puzzle chunk ${index} (HTTP ${res.status})`);
        return res.json() as Promise<RawPuzzle[]>;
      })
      .then((rows) => {
        if (!Array.isArray(rows)) throw new Error(`Puzzle chunk ${index} is malformed`);
        return rows.map(decodePuzzle);
      });
    this.chunkCache.set(index, p);
    p.catch(() => this.chunkCache.delete(index)); // allow a retry after a network error
    return p;
  }

  /** Chunk indexes ordered by how close their average rating is to the target. */
  private chunkOrder(target: number): number[] {
    const chunks = this.manifest?.chunks ?? [];
    return chunks
      .map((c, i) => ({ i, d: Math.abs(c.avg - target), avg: c.avg }))
      .sort((a, b) => a.d - b.d || a.i - b.i)
      .map((o) => o.i);
  }

  async pick(opts: PickOptions): Promise<Puzzle> {
    const m = this.manifest;
    if (!m) throw new Error('Puzzle store is not initialised');
    const rng = opts.rng ?? Math.random;
    const seen = new Set(opts.seen);
    const recent = new Set(opts.recent);
    const target = Math.max(m.ratingRange[0], Math.min(m.ratingRange[1], opts.rating));
    const order = this.chunkOrder(target);

    // First pass: unseen puzzles only. If the user has worked through the whole
    // pool, second pass ignores "seen" (but still avoids the recent list).
    for (const allowSeen of [false, true]) {
      for (let k = 0; k < order.length; k++) {
        // Stay near the target rating: 3 closest chunks, weighted to the closest.
        let chunkIndex = order[k];
        if (k === 0 && order.length > 2) {
          const roll = rng();
          chunkIndex = roll < 0.6 ? order[0] : roll < 0.85 ? order[1] : order[2];
        }
        const chunk = await this.loadChunk(chunkIndex);
        const pool = chunk.filter(
          (p) => p.id !== opts.excludeId && !recent.has(p.id) && (allowSeen || !seen.has(p.id)),
        );
        if (!pool.length) continue;
        // Closest ratings first, then pick randomly among the 8 best matches.
        const close = [...pool]
          .sort((a, b) => Math.abs(a.rating - target) - Math.abs(b.rating - target) || a.id.localeCompare(b.id))
          .slice(0, 8);
        return close[Math.floor(rng() * close.length) % close.length];
      }
    }
    throw new Error('No puzzle is available');
  }
}
