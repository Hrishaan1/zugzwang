import { Chess, type Square } from 'chess.js';
import {
  applyUci,
  moveMatches,
  parseUci,
  startPuzzle,
  checkedKingSquare,
  type ParsedMove,
  type Puzzle,
} from './puzzle';
import { ratingChange, type Outcome } from './rating';

export type Phase = 'solving' | 'opponent' | 'wrong' | 'solved' | 'revealed';
export type PromoPiece = 'q' | 'r' | 'b' | 'n';

export interface Feedback {
  kind: 'info' | 'good' | 'bad' | 'hint';
  text: string;
}

/** Everything needed to render and drive one puzzle attempt. Plain data only. */
export interface GameState {
  puzzle: Puzzle;
  runId: number;
  /** Current board position. */
  fen: string;
  /** Index in puzzle.moves of the solver move expected next. */
  step: number;
  phase: Phase;
  selected: Square | null;
  hintLevel: 0 | 1 | 2;
  hintUsed: boolean;
  promo: { from: Square; to: Square } | null;
  attempts: number;
  outcome: Outcome | null;
  delta: number | null;
  wrong: { from: Square; to: Square } | null;
  wrongKey: number;
  lastMove: { from: Square; to: Square } | null;
  lastMoveKey: number;
  prevFen: string | null;
  prevLastMove: { from: Square; to: Square } | null;
  feedback: Feedback;
}

export interface Transition {
  state: GameState;
  finished: Outcome | null;
}

export const COLOR_NAME = { w: 'White', b: 'Black' } as const;
export const PIECE_NAME: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export const PROMO_NAME: Record<PromoPiece, string> = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' };

/** Start the solver after the opponent's first move has been played. */
export function createGame(puzzle: Puzzle, runId: number): GameState {
  const { chess, firstMove } = startPuzzle(puzzle);
  return {
    puzzle,
    runId,
    fen: chess.fen(),
    step: 1,
    phase: 'solving',
    selected: null,
    hintLevel: 0,
    hintUsed: false,
    promo: null,
    attempts: 0,
    outcome: null,
    delta: null,
    wrong: null,
    wrongKey: 0,
    lastMove: { from: firstMove.from, to: firstMove.to },
    lastMoveKey: 1,
    prevFen: null,
    prevLastMove: null,
    feedback: {
      kind: 'info',
      text: `You play ${COLOR_NAME[puzzle.solverColor]}. Find the first move of the combination.`,
    },
  };
}

/** The move the solver has to find right now (or the last move once finished). */
export function expectedMoveOf(state: GameState): ParsedMove | null {
  if (state.step >= state.puzzle.moves.length) return parseUci(state.puzzle.moves[state.puzzle.moves.length - 1]);
  return parseUci(state.puzzle.moves[state.step]);
}

/** Legal destinations for the selected piece: square → isCapture. Empty unless solving. */
export function targetsFor(state: GameState): Map<Square, boolean> {
  const out = new Map<Square, boolean>();
  if (state.phase !== 'solving' || !state.selected) return out;
  const chess = new Chess(state.fen);
  for (const move of chess.moves({ square: state.selected, verbose: true })) {
    const isCapture = Boolean(move.captured) || move.flags.includes('e');
    out.set(move.to, out.get(move.to) || isCapture);
  }
  return out;
}

function withFeedback(state: GameState, feedback: Feedback): GameState {
  return { ...state, feedback };
}

/** Apply a legal move and check it against the line. */
function playMove(
  state: GameState,
  from: Square,
  to: Square,
  promotion: PromoPiece | undefined,
  userRating: number,
): Transition {
  const chess = new Chess(state.fen);
  let move;
  try {
    move = chess.move({ from, to, promotion });
  } catch {
    move = null;
  }
  if (!move) return { state: withFeedback(state, { kind: 'bad', text: 'That move is not legal. Try again.' }), finished: null };

  const expectedUci = state.puzzle.moves[state.step];
  const cheer = { kind: 'good' as const, text: 'Exact. Keep going.' };

  if (moveMatches(expectedUci, move)) {
    const isLast = state.step === state.puzzle.moves.length - 1;
    if (isLast) {
      const outcome: Outcome = state.hintUsed ? 'hinted' : 'clean';
      const delta = ratingChange(userRating, state.puzzle.rating, outcome);
      return {
        state: {
          ...state,
          fen: chess.fen(),
          step: state.step + 1,
          phase: 'solved',
          outcome,
          delta,
          selected: null,
          promo: null,
          hintLevel: 0,
          wrong: null,
          lastMove: { from, to },
          lastMoveKey: state.lastMoveKey + 1,
          feedback: {
            kind: 'good',
            text: outcome === 'clean' ? 'Solved. Clean combination.' : 'Solved with a hint. The line is yours.',
          },
        },
        finished: outcome,
      };
    }
    const remaining = (state.puzzle.moves.length - state.step - 1) / 2;
    return {
      state: {
        ...state,
        fen: chess.fen(),
        step: state.step + 1,
        phase: 'opponent',
        selected: null,
        promo: null,
        hintLevel: 0,
        wrong: null,
        lastMove: { from, to },
        lastMoveKey: state.lastMoveKey + 1,
        feedback: { ...cheer, text: `Exact. ${remaining} move${remaining === 1 ? '' : 's'} to find.` },
      },
      finished: null,
    };
  }

  // Legal, but not the puzzle's move: show it, then undo (see undoWrongMove).
  const attempts = state.attempts + 1;
  const autoHint = attempts >= 2 && state.hintLevel === 0;
  return {
    state: {
      ...state,
      fen: chess.fen(),
      phase: 'wrong',
      selected: null,
      promo: null,
      attempts,
      wrong: { from, to },
      wrongKey: state.wrongKey + 1,
      prevFen: state.fen,
      prevLastMove: state.lastMove,
      lastMove: { from, to },
      lastMoveKey: state.lastMoveKey + 1,
      hintLevel: autoHint ? 1 : state.hintLevel,
      hintUsed: state.hintUsed || autoHint,
      feedback: {
        kind: 'bad',
        text: autoHint ? 'Not quite. A hint is now on the board.' : 'Not quite. Try another move.',
      },
    },
    finished: null,
  };
}

/** Handle a tap/click on a square. */
export function clickSquare(state: GameState, square: Square, userRating: number): Transition {
  if (state.phase !== 'solving' || state.promo) return { state, finished: null };
  const chess = new Chess(state.fen);
  const piece = chess.get(square);
  const mine = Boolean(piece && piece.color === state.puzzle.solverColor);

  if (!state.selected) {
    if (mine) return { state: { ...state, selected: square }, finished: null };
    if (piece) {
      return {
        state: withFeedback(state, { kind: 'info', text: `That is not your piece. You play ${COLOR_NAME[state.puzzle.solverColor]}.` }),
        finished: null,
      };
    }
    return { state: withFeedback(state, { kind: 'info', text: 'Pick one of your pieces first.' }), finished: null };
  }

  if (square === state.selected) return { state: { ...state, selected: null }, finished: null };
  if (mine) return { state: { ...state, selected: square }, finished: null };

  const legal = chess.moves({ square: state.selected, verbose: true }).filter((m) => m.to === square);
  if (!legal.length) return { state: { ...state, selected: null }, finished: null };

  if (legal.some((m) => m.promotion)) {
    return { state: { ...state, promo: { from: state.selected, to: square } }, finished: null };
  }
  return playMove(state, state.selected, square, undefined, userRating);
}

/** The user picked a piece in the promotion dialog. */
export function choosePromotion(state: GameState, piece: PromoPiece, userRating: number): Transition {
  if (state.phase !== 'solving' || !state.promo) return { state, finished: null };
  return playMove(state, state.promo.from, state.promo.to, piece, userRating);
}

export function cancelPromotion(state: GameState): GameState {
  if (!state.promo) return state;
  return { ...state, promo: null, selected: null };
}

/** Reveal one more hint step. The first hint names the piece, the second the move. */
export function requestHint(state: GameState): GameState {
  if (state.phase !== 'solving') return state;
  const move = expectedMoveOf(state);
  if (!move) return state;
  if (state.hintLevel === 0) {
    return {
      ...state,
      hintLevel: 1,
      hintUsed: true,
      feedback: { kind: 'hint', text: `Hint: move the ${describePieceOn(state, move.from)} on ${move.from}.` },
    };
  }
  if (state.hintLevel === 1) {
    const promo = move.promotion ? ` and promote to ${PROMO_NAME[move.promotion]}` : '';
    return {
      ...state,
      hintLevel: 2,
      hintUsed: true,
      feedback: { kind: 'hint', text: `Hint: play ${move.from} to ${move.to}${promo}.` },
    };
  }
  return state;
}

function describePieceOn(state: GameState, square: Square): string {
  const chess = new Chess(state.fen);
  const piece = chess.get(square);
  if (!piece) return 'piece';
  return `${COLOR_NAME[piece.color].toLowerCase()} ${PIECE_NAME[piece.type]}`;
}

/** Play a correct move for the solver (used by tests and shortcuts). */
export function playCorrectMove(state: GameState, userRating: number): Transition {
  if (state.phase !== 'solving') return { state, finished: null };
  const move = expectedMoveOf(state);
  if (!move) return { state, finished: null };
  return playMove(state, move.from, move.to, move.promotion, userRating);
}

/** The opponent answers from the stored line (called after a short delay in the UI). */
export function opponentReply(state: GameState): Transition {
  if (state.phase !== 'opponent') return { state, finished: null };
  const chess = new Chess(state.fen);
  const uci = state.puzzle.moves[state.step];
  const move = applyUci(chess, uci);
  if (!move) {
    // Should never happen for validated puzzles; fail safe by ending the attempt.
    return revealSolution(state, 0);
  }
  return {
    state: {
      ...state,
      fen: chess.fen(),
      step: state.step + 1,
      phase: 'solving',
      selected: null,
      hintLevel: 0,
      lastMove: { from: move.from, to: move.to },
      lastMoveKey: state.lastMoveKey + 1,
      feedback: { kind: 'info', text: 'Your move. Keep the combination going.' },
    },
    finished: null,
  };
}

/** Undo a wrong attempt and hand the move back to the solver. */
export function undoWrongMove(state: GameState): GameState {
  if (state.phase !== 'wrong' || state.prevFen === null) return state;
  return {
    ...state,
    fen: state.prevFen,
    phase: 'solving',
    selected: null,
    wrong: null,
    prevFen: null,
    lastMove: state.prevLastMove,
    // keep lastMoveKey unchanged: the restored board must not replay the opponent's last slide
    lastMoveKey: state.lastMoveKey - 1,
    feedback: { kind: 'bad', text: state.hintLevel > 0 ? 'Not quite. Use the hint and try again.' : 'Not quite. Try another move.' },
  };
}

/** Play the rest of the line and mark the puzzle as revealed. */
export function revealSolution(state: GameState, userRating: number): Transition {
  if (state.phase !== 'solving' && state.phase !== 'opponent' && state.phase !== 'wrong') {
    return { state, finished: null };
  }
  const chess = new Chess(state.fen);
  let lastFrom = state.lastMove?.from ?? null;
  let lastTo = state.lastMove?.to ?? null;
  const fromStep = state.phase === 'wrong' ? state.step : state.step;
  for (let i = fromStep; i < state.puzzle.moves.length; i++) {
    const move = applyUci(chess, state.puzzle.moves[i]);
    if (!move) break;
    lastFrom = move.from;
    lastTo = move.to;
  }
  const delta = ratingChange(userRating, state.puzzle.rating, 'revealed');
  const lastMove = lastFrom && lastTo ? { from: lastFrom, to: lastTo } : state.lastMove;
  return {
    state: {
      ...state,
      fen: chess.fen(),
      step: state.puzzle.moves.length,
      phase: 'revealed',
      outcome: 'revealed',
      delta,
      selected: null,
      promo: null,
      hintLevel: 0,
      wrong: null,
      prevFen: null,
      lastMove,
      lastMoveKey: state.lastMoveKey + 1,
      feedback: { kind: 'info', text: 'Solution played. Study the line, then take the next puzzle.' },
    },
    finished: 'revealed',
  };
}

/** Square of the king in check on the current position (for the board highlight). */
export function checkSquareOf(state: GameState): Square | null {
  try {
    return checkedKingSquare(new Chess(state.fen));
  } catch {
    return null;
  }
}

/** Solver move slots with their state for the progress pips. */
export function moveSlotsOf(state: GameState): Array<'done' | 'now' | 'todo'> {
  const total = state.puzzle.solverMoves;
  const out: Array<'done' | 'now' | 'todo'> = [];
  for (let k = 0; k < total; k++) {
    const idx = 2 * k + 1;
    if (state.phase === 'solved' || state.phase === 'revealed' || idx < state.step) out.push('done');
    else if (idx === state.step) out.push('now');
    else out.push('todo');
  }
  return out;
}
