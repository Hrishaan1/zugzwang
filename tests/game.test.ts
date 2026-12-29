import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import {
  cancelPromotion,
  choosePromotion,
  clickSquare,
  createGame,
  moveSlotsOf,
  opponentReply,
  playCorrectMove,
  requestHint,
  revealSolution,
  targetsFor,
  undoWrongMove,
  type GameState,
} from '../src/lib/game';
import { parseUci } from '../src/lib/puzzle';
import { ratingChange } from '../src/lib/rating';
import { fixturePuzzle } from './fixtures';

const USER = 1200;

function start(name: Parameters<typeof fixturePuzzle>[0], runId = 1): GameState {
  return createGame(fixturePuzzle(name), runId);
}

/** Play the whole line with correct moves; returns the final state. */
function solveAll(state: GameState, userRating = USER): { state: GameState; finished: string[] } {
  let g = state;
  const finished: string[] = [];
  let guard = 0;
  while (g.phase !== 'solved' && g.phase !== 'revealed' && guard++ < 30) {
    if (g.phase === 'solving') {
      const res = playCorrectMove(g, userRating);
      g = res.state;
      if (res.finished) finished.push(res.finished);
    } else if (g.phase === 'opponent') {
      const res = opponentReply(g);
      g = res.state;
      if (res.finished) finished.push(res.finished);
    }
  }
  return { state: g, finished };
}

describe('puzzle flow', () => {
  it('starts after the opponent move with the solver to move', () => {
    const g = start('promotion');
    expect(g.phase).toBe('solving');
    expect(g.step).toBe(1);
    expect(g.puzzle.solverColor).toBe('w');
    expect(new Chess(g.fen).turn()).toBe('w');
    expect(g.lastMove).toEqual({ from: 'c4', to: 'b4' });
    expect(g.feedback.kind).toBe('info');
  });

  it('solves a four-move promotion puzzle end to end', () => {
    const { state, finished } = solveAll(start('promotion'));
    expect(state.phase).toBe('solved');
    expect(state.outcome).toBe('clean');
    expect(state.step).toBe(8);
    expect(finished).toEqual(['clean']);
    const finalChess = new Chess(state.fen);
    expect(finalChess.get('h8')?.type).toBe('q');
    expect(finalChess.get('h8')?.color).toBe('w');
    expect(state.delta).toBe(ratingChange(USER, 600, 'clean'));
    expect(state.feedback.text).toMatch(/Solved/);
  });

  it('auto-replies with the opponent move and hands the turn back', () => {
    const g = start('castling');
    const correct = parseUci(g.puzzle.moves[1])!;
    const afterOne = playCorrectMove(g, USER);
    expect(afterOne.state.phase).toBe('opponent');
    expect(afterOne.finished).toBeNull();
    expect(afterOne.state.feedback.text).toContain('Exact');
    // Input is locked while the opponent is "thinking".
    const locked = clickSquare(afterOne.state, 'b1', USER);
    expect(locked.state).toBe(afterOne.state);

    expect(correct.to).toBe('c1'); // the solver castles first
    const reply = opponentReply(afterOne.state);
    expect(reply.state.phase).toBe('solving');
    expect(reply.state.step).toBe(3);
    expect(reply.state.lastMove).toEqual({ from: 'h3', to: 'f1' }); // opponent's reply from the line
    expect(new Chess(reply.state.fen).turn()).toBe('w');
    expect(opponentReply(reply.state).state).toBe(reply.state); // not the opponent's turn any more
  });

  it('handles castling by the solver (e1c1 moves king and rook)', () => {
    const g = start('castling');
    // Wrong: selecting the king then a non-castling square must not break anything.
    expect(g.selected).toBeNull();
    const sel = clickSquare(g, 'e1', USER);
    expect(sel.state.selected).toBe('e1');
    const targets = targetsFor(sel.state);
    expect(targets.has('c1')).toBe(true); // queenside castling target
    expect(targets.has('g1')).toBe(false); // kingside is blocked
    expect(targets.get('d1')).toBe(false);

    const castled = clickSquare(sel.state, 'c1', USER);
    expect(castled.state.phase).toBe('opponent');
    const chess = new Chess(castled.state.fen);
    expect(chess.get('c1')).toMatchObject({ type: 'k', color: 'w' });
    expect(chess.get('d1')).toMatchObject({ type: 'r', color: 'w' });
    expect(chess.get('e1')).toBeUndefined();
    expect(chess.get('a1')).toBeUndefined();

    const { state } = solveAll(castled.state);
    expect(state.phase).toBe('solved');
    expect(state.outcome).toBe('clean');
  });

  it('accepts an under-promotion and rejects the wrong promotion piece', () => {
    const g = start('underpromotion');
    // e7e8n is the only winning first move: click e7 -> e8 opens the promotion picker.
    const sel = clickSquare(g, 'e7', USER).state;
    expect(sel.selected).toBe('e7');
    const promo = clickSquare(sel, 'e8', USER).state;
    expect(promo.promo).toEqual({ from: 'e7', to: 'e8' });
    expect(promo.step).toBe(1); // nothing has moved yet
    expect(new Chess(promo.fen).get('e7')?.type).toBe('p');

    // Promoting to a queen is legal but not the puzzle move: try again.
    const wrongQueen = choosePromotion(promo, 'q', USER);
    expect(wrongQueen.state.phase).toBe('wrong');
    expect(wrongQueen.finished).toBeNull();
    const undone = undoWrongMove(wrongQueen.state);
    expect(undone.phase).toBe('solving');
    expect(undone.fen).toBe(g.fen);
    expect(new Chess(undone.fen).get('e7')?.type).toBe('p');

    // Cancel also closes the picker without moving.
    const closed = cancelPromotion(promo);
    expect(closed.promo).toBeNull();

    // The picker closed on the wrong attempt; reopen it and promote to a knight.
    expect(undone.promo).toBeNull();
    const retrySel = clickSquare(undone, 'e7', USER).state;
    const reopened = clickSquare(retrySel, 'e8', USER).state;
    expect(reopened.promo).toEqual({ from: 'e7', to: 'e8' });
    const right = choosePromotion(reopened, 'n', USER);
    expect(right.state.phase).toBe('opponent');
    expect(new Chess(right.state.fen).get('e8')).toMatchObject({ type: 'n', color: 'w' });

    const { state } = solveAll(right.state);
    expect(state.phase).toBe('solved');
    // One wrong try is forgiven: the solve still counts as clean.
    expect(state.outcome).toBe('clean');
    expect(state.hintUsed).toBe(false);
    expect(state.attempts).toBe(1);
  });

  it('handles en passant and the opponent promotion in the same line', () => {
    const g = start('enPassant');
    const sel = clickSquare(g, 'a5', USER).state;
    expect(targetsFor(sel).has('b6')).toBe(true);
    const captured = clickSquare(sel, 'b6', USER).state; // en passant
    expect(captured.phase).toBe('opponent');
    const afterEp = new Chess(captured.fen);
    expect(afterEp.get('b6')).toMatchObject({ type: 'p', color: 'w' });
    expect(afterEp.get('b5')).toBeUndefined(); // the captured pawn is gone

    const reply = opponentReply(captured).state;
    // Opponent promoted to a queen on f1 with check.
    expect(new Chess(reply.fen).get('f1')).toMatchObject({ type: 'q', color: 'b' });
    expect(reply.feedback.kind).toBe('info');
    const replySel = clickSquare(reply, 'g2', USER).state;
    expect(targetsFor(replySel).get('f1')).toBe(true); // capture the new queen
    const done = clickSquare(replySel, 'f1', USER);
    expect(done.state.phase).toBe('solved');
    expect(done.finished).toBe('clean');
    expect(new Chess(done.state.fen).get('f1')).toMatchObject({ type: 'k', color: 'w' });
  });

  it('plays a Black-solver puzzle correctly', () => {
    const g = start('blackToMove');
    expect(g.puzzle.solverColor).toBe('b');
    // White piece is not selectable for the Black solver.
    const notMine = clickSquare(g, 'h6', USER);
    expect(notMine.state.selected).toBeNull();
    expect(notMine.state.feedback.text).toContain('not your piece');
    // A Black piece is: king f6 -> f5.
    const sel = clickSquare(g, 'f6', USER).state;
    expect(sel.selected).toBe('f6');
    expect(targetsFor(sel).has('f5')).toBe(true);
    const moved = clickSquare(sel, 'f5', USER).state;
    expect(moved.phase).toBe('opponent');
    const { state } = solveAll(moved);
    expect(state.phase).toBe('solved');
    expect(state.outcome).toBe('clean');
  });
});

describe('mistakes, hints and solution', () => {
  it('selects, reselects and deselects cleanly', () => {
    const g = start('promotion');
    const a = clickSquare(g, 'h4', USER).state;
    expect(a.selected).toBe('h4');
    const b = clickSquare(a, 'g4', USER).state; // own king -> reselect
    expect(b.selected).toBe('g4');
    const c = clickSquare(b, 'g4', USER).state; // tap again -> deselect
    expect(c.selected).toBeNull();
    const empty = clickSquare(g, 'a1', USER);
    expect(empty.state.selected).toBeNull();
    expect(empty.state.feedback.kind).toBe('info');
  });

  it('shows a wrong legal move, takes it back, and auto-hints on the second miss', () => {
    const g = start('promotion');
    // g4g5 is legal but not the puzzle move (h4h5).
    const sel = clickSquare(g, 'g4', USER).state;
    expect(targetsFor(sel).has('g5')).toBe(true);
    const wrong = clickSquare(sel, 'g5', USER);
    expect(wrong.state.phase).toBe('wrong');
    expect(wrong.state.attempts).toBe(1);
    expect(wrong.state.feedback.kind).toBe('bad');
    expect(wrong.state.hintLevel).toBe(0);
    expect(new Chess(wrong.state.fen).get('g5')?.type).toBe('k');
    expect(wrong.state.prevFen).toBe(g.fen);

    const undone = undoWrongMove(wrong.state);
    expect(undone.phase).toBe('solving');
    expect(undone.fen).toBe(g.fen);
    expect(undone.wrong).toBeNull();
    expect(undone.attempts).toBe(1);
    expect(undone.lastMove).toEqual(g.lastMove);

    // Second miss unlocks hint 1 and marks the solve as hinted.
    const sel2 = clickSquare(undone, 'g4', USER).state;
    const wrong2 = clickSquare(sel2, 'g5', USER);
    expect(wrong2.state.attempts).toBe(2);
    expect(wrong2.state.hintLevel).toBe(1);
    expect(wrong2.state.hintUsed).toBe(true);
    expect(wrong2.state.feedback.text).toMatch(/hint/i);

    const back = undoWrongMove(wrong2.state);
    const { state } = solveAll(back);
    expect(state.phase).toBe('solved');
    expect(state.outcome).toBe('hinted');
    expect(state.delta).toBe(ratingChange(USER, 600, 'hinted'));
  });

  it('ignores undo when the position is not in the wrong-move state', () => {
    const g = start('promotion');
    expect(undoWrongMove(g)).toBe(g);
  });

  it('gives a two-step hint without moving pieces', () => {
    const g = start('promotion');
    const h1 = requestHint(g);
    expect(h1.hintLevel).toBe(1);
    expect(h1.hintUsed).toBe(true);
    expect(h1.fen).toBe(g.fen);
    expect(h1.feedback.kind).toBe('hint');
    expect(h1.feedback.text).toContain('h4');
    expect(h1.feedback.text).toMatch(/pawn/);

    const h2 = requestHint(h1);
    expect(h2.hintLevel).toBe(2);
    expect(h2.feedback.text).toContain('h4 to h5');
    expect(requestHint(h2)).toBe(h2); // no third hint

    const { state } = solveAll(h2);
    expect(state.outcome).toBe('hinted');
  });

  it('names the promotion piece in the second hint', () => {
    const g = start('underpromotion');
    const h2 = requestHint(requestHint(g));
    expect(h2.feedback.text).toContain('e7 to e8');
    expect(h2.feedback.text).toContain('knight');
  });

  it('reveals the whole line and counts as a rated loss', () => {
    const g = start('promotion');
    const { state, finished } = revealSolution(g, USER);
    expect(finished).toBe('revealed');
    expect(state.phase).toBe('revealed');
    expect(state.outcome).toBe('revealed');
    expect(state.step).toBe(8);
    const chess = new Chess(state.fen);
    expect(chess.get('h8')).toMatchObject({ type: 'q', color: 'w' });
    expect(chess.turn()).toBe('b'); // White just promoted, Black is to move
    expect(state.delta).toBe(ratingChange(USER, 600, 'revealed'));
    expect(state.delta).toBeLessThan(0);
    // Finished puzzles no longer accept input or a second reveal.
    expect(clickSquare(state, 'h4', USER).state).toBe(state);
    expect(revealSolution(state, USER).state).toBe(state);
    expect(requestHint(state)).toBe(state);
  });

  it('reveals from a mid-line position after some correct moves', () => {
    const g = start('promotion');
    const mid = opponentReply(playCorrectMove(g, USER).state).state; // solver move 1 + reply
    expect(mid.phase).toBe('solving');
    expect(mid.step).toBe(3);
    const { state } = revealSolution(mid, USER);
    expect(state.phase).toBe('revealed');
    expect(new Chess(state.fen).get('h8')?.type).toBe('q');
  });

  it('tracks solver move slots for the progress pips', () => {
    const g = start('promotion');
    expect(moveSlotsOf(g)).toEqual(['now', 'todo', 'todo', 'todo']);
    const mid = opponentReply(playCorrectMove(g, USER).state).state;
    expect(moveSlotsOf(mid)).toEqual(['done', 'now', 'todo', 'todo']);
    expect(moveSlotsOf(solveAll(g).state)).toEqual(['done', 'done', 'done', 'done']);
    expect(moveSlotsOf(revealSolution(g, USER).state)).toEqual(['done', 'done', 'done', 'done']);
  });

  it('never mutates the previous state object', () => {
    const g = start('promotion');
    const snapshot = JSON.stringify(g);
    playCorrectMove(g, USER);
    clickSquare(g, 'h4', USER);
    requestHint(g);
    revealSolution(g, USER);
    expect(JSON.stringify(g)).toBe(snapshot);
  });
});
