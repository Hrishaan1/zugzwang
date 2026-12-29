import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { applyUci, decodePuzzle, parseUci, type RawPuzzle } from '../src/lib/puzzle';
import type { PuzzleManifest } from '../src/lib/store';
import { isMateTheme } from '../src/lib/themes';

/**
 * Integration checks against the generated pack in public/puzzles.
 * The pack is built from the Lichess database by scripts/build-puzzles.mjs
 * (and is regenerated on Vercel at build time), so this suite is skipped
 * when the pack has not been generated yet.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const PACK_DIR = path.resolve(here, '..', 'public', 'puzzles');
const manifestPath = path.join(PACK_DIR, 'manifest.json');
const hasPack = fs.existsSync(manifestPath);

describe.skipIf(!hasPack)('generated puzzle pack', () => {
  const manifest = hasPack ? (JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as PuzzleManifest) : null;

  it('is genuinely large and made of multi-move puzzles only', () => {
    const m = manifest!;
    expect(m.poolSize).toBeGreaterThanOrEqual(30_000);
    expect(m.minSolverMoves).toBeGreaterThanOrEqual(2);
    expect(Object.keys(m.solverMovesHistogram).map(Number).sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(m.solverMovesHistogram['1' as keyof typeof m.solverMovesHistogram]).toBeUndefined();
    const total = Object.values(m.solverMovesHistogram).reduce((a, b) => a + b, 0);
    expect(total).toBe(m.poolSize);
    // A real mix: at least 10% of the pool needs four or more solver moves.
    const deep = (m.solverMovesHistogram['4'] ?? 0) + (m.solverMovesHistogram['5'] ?? 0) + (m.solverMovesHistogram['6'] ?? 0) + (m.solverMovesHistogram['7'] ?? 0) + (m.solverMovesHistogram['8'] ?? 0);
    expect(deep / m.poolSize).toBeGreaterThan(0.1);
    expect(m.chunks.reduce((a, c) => a + c.n, 0)).toBe(m.poolSize);
    expect(m.chunks.length).toBe(Math.ceil(m.poolSize / m.chunkSize));
    expect(m.ratingRange[0]).toBeLessThan(m.ratingRange[1]);
  });

  it('decodes every puzzle, replays every line legally, and finds castling, en passant and promotions', () => {
    const m = manifest!;
    let puzzles = 0;
    let solverMovesPlayed = 0;
    let castling = 0;
    let castlingBySolver = 0;
    let enPassant = 0;
    let promotions = 0;
    let solverUnderpromotions = 0;
    let mates = 0;
    let promotionsBySolver = 0;
    const ids = new Set<string>();
    const solverMoveCounts: Record<string, number> = {};

    for (let ci = 0; ci < m.chunks.length; ci++) {
      const file = path.join(PACK_DIR, `c${String(ci).padStart(3, '0')}.json`);
      expect(fs.existsSync(file), file).toBe(true);
      const rows = JSON.parse(fs.readFileSync(file, 'utf8')) as RawPuzzle[];
      expect(rows.length).toBe(m.chunks[ci].n);

      for (const row of rows) {
        const puzzle = decodePuzzle(row);
        expect(ids.has(puzzle.id), `duplicate id ${puzzle.id}`).toBe(false);
        ids.add(puzzle.id);
        expect(puzzle.moves.length % 2).toBe(0);
        expect(puzzle.solverMoves).toBeGreaterThanOrEqual(2);
        expect(puzzle.solverMoves).toBe(puzzle.moves.length / 2);
        solverMoveCounts[String(puzzle.solverMoves)] = (solverMoveCounts[String(puzzle.solverMoves)] ?? 0) + 1;

        // Replay the whole line from the raw FEN. The first move is the opponent's,
        // the last one is the solver's, and every single move must be legal.
        const chess = new Chess(puzzle.fen);
        const opponent = chess.turn();
        for (let i = 0; i < puzzle.moves.length; i++) {
          expect(parseUci(puzzle.moves[i])).not.toBeNull();
          const isSolverMove = i % 2 === 1;
          const move = applyUci(chess, puzzle.moves[i]);
          expect(move, `${puzzle.id} ply ${i + 1} (${puzzle.moves[i]})`).not.toBeNull();
          if (isSolverMove) {
            solverMovesPlayed++;
            expect(move!.color, `${puzzle.id} solver move colour`).toBe(puzzle.solverColor);
            if (move!.promotion) {
              promotionsBySolver++;
              if (move!.promotion !== 'q') solverUnderpromotions++;
            }
          } else {
            expect(move!.color, `${puzzle.id} opponent move colour`).toBe(opponent);
          }
          if (move!.flags.includes('k') || move!.flags.includes('q')) {
            castling++;
            if (isSolverMove) castlingBySolver++;
          }
          if (move!.flags.includes('e')) enPassant++;
          if (move!.promotion) promotions++;
        }
        // Solver made the last move, so it is the opponent's turn in the final position.
        expect(chess.turn(), `${puzzle.id} should end after a solver move`).not.toBe(puzzle.solverColor);

        // Count mate-themed puzzles for the mix; the line may end in a position
        // where the loser resigned, so only theme tags are used here.
        if (puzzle.themes.some(isMateTheme)) mates++;
        puzzles++;
      }
    }

    expect(puzzles).toBe(m.poolSize);
    // 2 solver moves is the minimum; the pool averages well above that (≈2.9).
    expect(solverMovesPlayed / puzzles).toBeGreaterThanOrEqual(2.5);
    expect(solverMoveCounts).toEqual(m.solverMovesHistogram);
    expect(castling).toBeGreaterThan(0);
    expect(castlingBySolver).toBeGreaterThan(0);
    expect(enPassant).toBeGreaterThan(0);
    expect(promotions).toBeGreaterThan(100);
    expect(promotionsBySolver).toBeGreaterThan(100);
    expect(solverUnderpromotions).toBeGreaterThan(0);
    expect(mates / puzzles).toBeGreaterThan(0.05);

    console.log(
      `[pack] ${puzzles} puzzles, ${solverMovesPlayed} solver moves, ${castling} castles (${castlingBySolver} by solver), ` +
        `${enPassant} en passant, ${promotions} promotions (${promotionsBySolver} by solver, ${solverUnderpromotions} under), ` +
        `${mates} mate-tagged`,
    );
  }, 240_000);
});
