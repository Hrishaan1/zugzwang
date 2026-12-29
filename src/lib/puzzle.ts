import { Chess, type Color, type Move, type Square } from 'chess.js';
import { decodeThemeCode } from './themes';

/** Compact tuple stored in the puzzle chunks: [id, fen, uciLine, rating, themeBits(base36)] */
export type RawPuzzle = [string, string, string, number, string];

export interface Puzzle {
  id: string;
  /** FEN before the opponent's first move. */
  fen: string;
  /** UCI line: opponent, solver, opponent, solver, … always ends on a solver move. */
  moves: string[];
  rating: number;
  themes: string[];
  solverMoves: number;
  solverColor: Color;
}

export interface ParsedMove {
  from: Square;
  to: Square;
  promotion?: 'q' | 'r' | 'b' | 'n';
}

const UCI_RE = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

export function parseUci(uci: string): ParsedMove | null {
  const m = UCI_RE.exec(uci.trim());
  if (!m) return null;
  return {
    from: m[1] as Square,
    to: m[2] as Square,
    promotion: m[3] as ParsedMove['promotion'],
  };
}

/** True when a played move is exactly the move the puzzle asks for (promotion included). */
export function moveMatches(expectedUci: string, move: { from: string; to: string; promotion?: string }): boolean {
  const expected = parseUci(expectedUci);
  if (!expected) return false;
  if (expected.from !== move.from || expected.to !== move.to) return false;
  return (expected.promotion ?? '') === ((move.promotion ?? '').toLowerCase());
}

/** Decode and sanity-check one tuple. Throws on malformed input. */
export function decodePuzzle(tuple: RawPuzzle): Puzzle {
  if (!Array.isArray(tuple) || tuple.length < 5) throw new Error('Malformed puzzle tuple');
  const [id, fen, uciLine, rating, themeCode] = tuple;
  if (typeof id !== 'string' || !id) throw new Error('Puzzle is missing an id');
  if (typeof fen !== 'string' || !fen) throw new Error(`Puzzle ${id} is missing a FEN`);
  if (typeof uciLine !== 'string') throw new Error(`Puzzle ${id} is missing moves`);
  const moves = uciLine.split(' ').filter(Boolean);
  // Multi-move rule: opponent first, solver last => even number of plies, at least 4.
  if (moves.length < 4 || moves.length % 2 !== 0) throw new Error(`Puzzle ${id} is not a multi-move line`);
  if (moves.some((m) => parseUci(m) === null)) throw new Error(`Puzzle ${id} has a malformed move`);
  if (typeof rating !== 'number' || !Number.isFinite(rating)) throw new Error(`Puzzle ${id} has a bad rating`);

  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    throw new Error(`Puzzle ${id} has an invalid FEN`);
  }
  const opponent = chess.turn();
  // Initialised to the opponent only to satisfy the type; after ply 1 it is
  // always the side to move once the opponent's first move is on the board.
  let solverColor: Color = opponent;
  // Replay the whole line: every move must be legal and the last move must be
  // the solver's (opponent, solver, opponent, solver, …).
  for (let i = 0; i < moves.length; i++) {
    const parsed = parseUci(moves[i]);
    if (!parsed) throw new Error(`Puzzle ${id} has a malformed move`);
    let mv: Move | null = null;
    try {
      mv = chess.move({ from: parsed.from, to: parsed.to, promotion: parsed.promotion });
    } catch {
      mv = null;
    }
    if (!mv) throw new Error(`Puzzle ${id} has an illegal move in its line`);
    if (i === 0) {
      solverColor = chess.turn();
    } else {
      const expectedColor: Color = i % 2 === 1 ? solverColor : opponent;
      if (mv.color !== expectedColor) throw new Error(`Puzzle ${id} has a move by the wrong side`);
    }
  }
  if (chess.turn() !== opponent) throw new Error(`Puzzle ${id} does not end on a solver move`);

  return {
    id,
    fen,
    moves,
    rating,
    themes: decodeThemeCode(String(themeCode ?? '')),
    solverMoves: moves.length / 2,
    solverColor,
  };
}

/** Apply one UCI move on a chess.js instance. Returns the move or null when illegal. */
export function applyUci(chess: Chess, uci: string): Move | null {
  const parsed = parseUci(uci);
  if (!parsed) return null;
  try {
    return chess.move({ from: parsed.from, to: parsed.to, promotion: parsed.promotion });
  } catch {
    return null;
  }
}

/**
 * Build the position the solver sees: the opponent's first move is already on
 * the board and it is the solver's turn.
 */
export function startPuzzle(puzzle: Puzzle): { chess: Chess; firstMove: Move } {
  const chess = new Chess(puzzle.fen);
  const first = applyUci(chess, puzzle.moves[0]);
  if (!first) throw new Error(`Puzzle ${puzzle.id}: first move is illegal`);
  return { chess, firstMove: first };
}

/** Indexes inside puzzle.moves that belong to the solver (1, 3, 5, …). */
export function solverMoveIndices(plyCount: number): number[] {
  const out: number[] = [];
  for (let i = 1; i < plyCount; i += 2) out.push(i);
  return out;
}

/** Source square of the piece that is in check on the current position, if any. */
export function checkedKingSquare(chess: Chess): Square | null {
  if (!chess.inCheck()) return null;
  const color = chess.turn();
  const board = chess.board();
  for (const row of board) {
    for (const cell of row) {
      if (cell && cell.type === 'k' && cell.color === color) return cell.square;
    }
  }
  return null;
}

/** Display grid coordinates (col,row) for a square, given orientation. */
export function squareToDisplay(square: Square, orientation: Color): { col: number; row: number } {
  const file = square.charCodeAt(0) - 97; // a=0 … h=7
  const rank = Number(square[1]) - 1; // 1=0 … 8=7
  const col = orientation === 'w' ? file : 7 - file;
  const row = orientation === 'w' ? 7 - rank : rank;
  return { col, row };
}

/** Squares in display order (top-left → bottom-right). */
export function displaySquares(orientation: Color): Square[] {
  const out: Square[] = [];
  const files = orientation === 'w' ? 'abcdefgh' : 'hgfedcba';
  const ranks = orientation === 'w' ? '87654321' : '12345678';
  for (const r of ranks) for (const f of files) out.push(`${f}${r}` as Square);
  return out;
}
