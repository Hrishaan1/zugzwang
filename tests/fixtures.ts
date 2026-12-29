import { ALL_THEMES } from '../src/lib/themes';
import { decodePuzzle, type Puzzle, type RawPuzzle } from '../src/lib/puzzle';

/** Real puzzles taken from the generated Lichess pack (see scripts/build-puzzles.mjs). */
export const FIXTURE_LINES = {
  /** Solver = White. Queenside castling by the solver (e1c1). */
  castling: {
    id: 'iz1Hm',
    fen: 'r3k2r/p1p1bppp/1p3n2/3pN3/6b1/1PN3P1/PBPP1Q1P/R3KB1q b Qkq - 1 13',
    moves: 'g4h3 e1c1 h3f1 d1f1 h1f1 f2f1',
    rating: 1531,
    themes: ['trappedPiece', 'castling', 'middlegame', 'crushing'],
  },
  /** Solver = White. Under-promotion to a knight (e7e8n) is the only winning first move. */
  underpromotion: {
    id: 'erSYy',
    fen: '8/1p2Ppk1/5Qp1/2P5/8/7P/6PK/5q2 b - - 0 38',
    moves: 'f1f6 e7e8n g7f8 e8f6',
    rating: 1147,
    themes: ['fork', 'promotion', 'endgame', 'crushing'],
  },
  /** Solver = White. En passant (a5b6) as the first move; opponent promotes with check. */
  enPassant: {
    id: 'CNBVg',
    fen: '7k/1p5p/p7/P1p5/8/8/5pK1/8 b - - 0 51',
    moves: 'b7b5 a5b6 f2f1q g2f1',
    rating: 1102,
    themes: ['enPassant', 'endgame', 'crushing'],
  },
  /** Solver = White. Four solver moves, ending in a queen promotion (h7h8q). */
  promotion: {
    id: 'ijxu7',
    fen: '8/8/p1p5/Pp6/1Pk3KP/8/8/8 b - - 0 47',
    moves: 'c4b4 h4h5 b4a3 h5h6 b5b4 h6h7 b4b3 h7h8q',
    rating: 600,
    themes: ['quietMove', 'promotion', 'endgame', 'crushing'],
  },
  /** Solver = Black (board is flipped). Classic zugzwang study. */
  blackToMove: {
    id: 'uP6OL',
    fen: '8/8/5kpK/8/6P1/8/8/8 w - - 4 59',
    moves: 'g4g5 f6f5 h6h7 f5g5',
    rating: 806,
    themes: ['defensiveMove', 'endgame', 'crushing', 'zugzwang'],
  },
} as const;

export type FixtureName = keyof typeof FIXTURE_LINES;

export function encodeThemes(themes: readonly string[]): string {
  let mask = 0;
  for (const t of themes) {
    const i = ALL_THEMES.indexOf(t);
    if (i >= 0) mask |= 1 << i;
  }
  return mask.toString(36);
}

export function fixtureTuple(name: FixtureName, overrides: Partial<{ id: string; fen: string; moves: string; rating: number; themes: readonly string[] }> = {}): RawPuzzle {
  const f = { ...FIXTURE_LINES[name], ...overrides };
  return [f.id, f.fen, f.moves, f.rating, encodeThemes(f.themes)];
}

export function fixturePuzzle(name: FixtureName): Puzzle {
  return decodePuzzle(fixtureTuple(name));
}
