import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import {
  applyUci,
  decodePuzzle,
  displaySquares,
  moveMatches,
  parseUci,
  solverMoveIndices,
  squareToDisplay,
  startPuzzle,
} from '../src/lib/puzzle';
import { ALL_THEMES, decodeThemeCode, displayThemes, hasMateTheme, headlineFor, themeLabel } from '../src/lib/themes';
import { encodeThemes, fixturePuzzle, fixtureTuple } from './fixtures';

describe('decodePuzzle', () => {
  it('decodes a compact tuple and works out who the solver is', () => {
    const p = fixturePuzzle('promotion');
    expect(p.id).toBe('ijxu7');
    expect(p.solverColor).toBe('w');
    expect(p.solverMoves).toBe(4);
    expect(p.rating).toBe(600);
    expect(p.themes).toEqual(['quietMove', 'promotion', 'endgame', 'crushing']);
    expect(p.moves).toHaveLength(8);
  });

  it('detects a Black solver from the FEN (opponent moves first)', () => {
    const p = fixturePuzzle('blackToMove');
    expect(p.solverColor).toBe('b');
    expect(p.solverMoves).toBe(2);
  });

  it('detects a White solver when the FEN is Black to move', () => {
    const p = fixturePuzzle('castling');
    expect(p.solverColor).toBe('w');
  });

  it('rejects mate-in-1 lines (2 plies)', () => {
    const raw = fixtureTuple('enPassant', { moves: 'b7b5 a5b6' });
    expect(() => decodePuzzle(raw)).toThrow(/multi-move/i);
  });

  it('rejects lines with an odd number of plies', () => {
    const raw = fixtureTuple('enPassant', { moves: 'b7b5 a5b6 f2f1q' });
    expect(() => decodePuzzle(raw)).toThrow(/multi-move/i);
  });

  it('rejects malformed moves, illegal lines and invalid FENs', () => {
    expect(() => decodePuzzle(fixtureTuple('enPassant', { moves: 'b7b5 a5b6 f2f1q g2f1 zzzz qqqq' }))).toThrow(/malformed/i);
    // White is in check after ...f1=Q+; Kg1 is still attacked, so this line is illegal.
    expect(() => decodePuzzle(fixtureTuple('enPassant', { moves: 'b7b5 a5b6 f2f1q g2g1' }))).toThrow(/illegal/i);
    // An illegal move deep in the line is caught too.
    expect(() => decodePuzzle(fixtureTuple('promotion', { moves: 'c4b4 h4h5 b4a3 h5h6 b5b4 h6h7 b4b3 h7h5' }))).toThrow(/illegal/i);
  });

  it('rejects an illegal first move and broken tuples', () => {
    expect(() => decodePuzzle(fixtureTuple('enPassant', { moves: 'c5c3 a5b6 f2f1q g2f1' }))).toThrow(/illegal/i);
    expect(() => decodePuzzle(['x', 'not a fen', 'a2a4 a7a5 h2h3 h7h6', 1000, '0'] as never)).toThrow(/FEN/i);
    expect(() => decodePuzzle([] as never)).toThrow(/Malformed/i);
    expect(() => decodePuzzle(['x', fixtureTuple('enPassant')[1], 'b7b5 a5b6 f2f1q g2f1', NaN, '0'] as never)).toThrow(/rating/i);
  });
});

describe('parseUci / moveMatches', () => {
  it('parses normal moves and promotions', () => {
    expect(parseUci('e2e4')).toEqual({ from: 'e2', to: 'e4', promotion: undefined });
    expect(parseUci('h7h8q')).toEqual({ from: 'h7', to: 'h8', promotion: 'q' });
    expect(parseUci('e7e8n')).toEqual({ from: 'e7', to: 'e8', promotion: 'n' });
    expect(parseUci('e2e9')).toBeNull();
    expect(parseUci('e2e4k')).toBeNull();
    expect(parseUci('')).toBeNull();
  });

  it('matches from, to and the promotion piece exactly', () => {
    expect(moveMatches('e7e8n', { from: 'e7', to: 'e8', promotion: 'n' })).toBe(true);
    expect(moveMatches('e7e8n', { from: 'e7', to: 'e8', promotion: 'q' })).toBe(false);
    expect(moveMatches('e7e8n', { from: 'e7', to: 'e8' })).toBe(false);
    expect(moveMatches('e7e8q', { from: 'e7', to: 'e8', promotion: 'Q' })).toBe(true);
    expect(moveMatches('e2e4', { from: 'e2', to: 'e4', promotion: undefined })).toBe(true);
    expect(moveMatches('e2e4', { from: 'e2', to: 'e4', promotion: 'q' })).toBe(false);
    expect(moveMatches('e2e4', { from: 'd2', to: 'e4' })).toBe(false);
    expect(moveMatches('bogus', { from: 'e2', to: 'e4' })).toBe(false);
  });
});

describe('startPuzzle / applyUci', () => {
  it('applies the opponent move first and leaves the solver to move', () => {
    const p = fixturePuzzle('enPassant');
    const { chess, firstMove } = startPuzzle(p);
    expect(firstMove.from).toBe('b7');
    expect(firstMove.to).toBe('b5');
    expect(chess.turn()).toBe('w');
    // En passant right is available to the solver's a5 pawn.
    const ep = chess.moves({ square: 'a5', verbose: true }).find((m) => m.to === 'b6');
    expect(ep?.flags).toContain('e');
  });

  it('returns null for illegal UCI moves instead of throwing', () => {
    const chess = new Chess();
    expect(applyUci(chess, 'e2e5')).toBeNull();
    expect(applyUci(chess, 'nonsense')).toBeNull();
    expect(chess.fen()).toBe(new Chess().fen());
    expect(applyUci(chess, 'e2e4')?.to).toBe('e4');
  });

  it('lists solver move indexes (odd plies)', () => {
    expect(solverMoveIndices(4)).toEqual([1, 3]);
    expect(solverMoveIndices(8)).toEqual([1, 3, 5, 7]);
  });
});

describe('display helpers', () => {
  it('flips coordinates for a Black solver', () => {
    expect(squareToDisplay('a8', 'w')).toEqual({ col: 0, row: 0 });
    expect(squareToDisplay('h1', 'w')).toEqual({ col: 7, row: 7 });
    expect(squareToDisplay('a8', 'b')).toEqual({ col: 7, row: 7 });
    expect(squareToDisplay('h1', 'b')).toEqual({ col: 0, row: 0 });
    expect(displaySquares('w')[0]).toBe('a8');
    expect(displaySquares('b')[0]).toBe('h1');
    expect(displaySquares('w')).toHaveLength(64);
  });
});

describe('themes', () => {
  it('round-trips theme bit masks', () => {
    expect(ALL_THEMES).toHaveLength(28);
    const themes = ['castling', 'promotion', 'zugzwang'];
    // Decoded in shared/themes.json order (promotion, castling, … zugzwang).
    expect(decodeThemeCode(encodeThemes(themes))).toEqual(['promotion', 'castling', 'zugzwang']);
    expect(decodeThemeCode('0')).toEqual([]);
    expect(decodeThemeCode('not-a-number')).toEqual([]);
  });

  it('labels mate themes with the solver move count', () => {
    expect(themeLabel('mateIn2', 2)).toBe('MATE IN 2');
    expect(themeLabel('mate', 3)).toBe('MATE IN 3');
    expect(themeLabel('xRayAttack', 2)).toBe('X-RAY ATTACK');
    expect(hasMateTheme(['mateIn3', 'fork'])).toBe(true);
    expect(hasMateTheme(['fork', 'pin'])).toBe(false);
    expect(headlineFor(['mateIn4', 'sacrifice'], 4)).toBe('MATE IN 4');
    expect(headlineFor(['sacrifice', 'fork'], 3)).toBe('FIND THE WIN');
  });

  it('picks up to three readable chips, never duplicating the mate label', () => {
    const chips = displayThemes(['middlegame', 'fork', 'mateIn2', 'mate', 'crushing'], 2);
    expect(chips).toEqual(['FORK', 'MATE IN 2', 'MIDDLEGAME']);
    expect(displayThemes([], 2)).toEqual([]);
  });
});
