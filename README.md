# ZUGZWANG

**Unlimited multi-move chess puzzles. No sign-up. No daily limit.**

Zugzwang is a standalone chess tactics app with a constructivist risograph-poster look: warm paper, ink, one vermilion drum, one cobalt drum, mustard accents, halftone shadows and a poster type stack (Anton / Space Mono / Archivo). Every puzzle needs **two or more solver moves** — there are no mate-in-1 drills in the pool.

## Live

- App: _set after the first production deploy_
- Source: <https://github.com/Hrishaan1/zugzwang>

## What it does

- **60,000 multi-move puzzles** filtered from the Lichess open puzzle database, split into 75 lazy-loaded JSON chunks (about 36 KB gzipped each, plus a ~1 KB manifest).
- Play the position from the solver's side of the board (the board flips for Black). Tap a piece, tap its destination. Legal targets are marked; captures get a ring.
- The opponent replies from the puzzle line automatically after every correct move. Wrong legal moves flash, shake and are taken back; an illegal destination simply deselects.
- Promotion picker for every pawn promotion, including under-promotions. Castling and en passant work through `chess.js`.
- **Hint** (two steps: the piece, then the move) and **Solution** (plays the rest of the line).
- **Next puzzle** skips an unsolved puzzle (not rated) or moves on after a solve.
- Local Elo rating (start 1200, K = 32): clean solve = 1, hinted solve = 0.65, revealed = 0, skipped = unrated. Rating history sparkline, solved count, accuracy, streak and best streak are kept in `localStorage` only.
- The picker aims for puzzles near your rating, never repeats the last 300 puzzles, and avoids everything you have already solved until the whole pool is exhausted.
- Mobile-first controls: 42 px squares at 390 px wide, primary **Next puzzle** button kept above the fold, no horizontal scroll, safe-area padding, reduced-motion support.
- No backend, no API key, no accounts, no third-party requests at runtime (fonts are self-hosted).

## Puzzle pool

- **Source:** [Lichess open puzzle database](https://database.lichess.org/#puzzles) — `https://database.lichess.org/lichess_db_puzzle.csv.zst` (CC0). The 2026 snapshot used for the numbers below contains 6,217,718 puzzles.
- **Multi-move rule:** Lichess lines start with the opponent's move and end with the solver's move (2 plies per solver move). Only lines with **2 to 8 solver moves** (4–16 plies) are kept, so mate-in-1 (2 plies) and 3-ply oddities never enter the pack.
- **Quality filters:** rating 600–2800, popularity ≥ 90, at least 150 plays. The most popular lines are kept first.
- **Mix per solver-move count (60,000 total):**

  | Solver moves | Puzzles |
  | --- | ---: |
  | 2 | 27,000 |
  | 3 | 18,000 |
  | 4 | 9,000 |
  | 5 | 4,405 |
  | 6 | 1,141 |
  | 7 | 336 |
  | 8 | 118 |

- **Validation:** every selected line is replayed move by move with `chess.js` at build time; a line with any illegal move is rejected. In the snapshot above, 0 candidate lines failed validation. 15,283 puzzles are mate-tagged, 158 contain castling (5 by the solver), 104 contain en passant and 6,271 contain a promotion (4,249 by the solver, 13 under-promotions).
- **Packaging:** puzzles are sorted by rating and written as 800-puzzle chunks `public/puzzles/c000.json … c074.json` plus `public/puzzles/manifest.json` (pool size, histograms, per-chunk rating bands). Each puzzle is a compact tuple: `[id, fen, uciLine, rating, themeBits]`.
- **Generated at build time.** The 6.5 MB pack is not committed. `npm run build` (and Vercel) runs `scripts/ensure-puzzles.mjs`, which calls `scripts/build-puzzles.mjs` when the pack is missing. That script downloads the database to the OS temp dir (cached between runs), streams it with Node's built-in zstd support, filters, validates and writes the chunks. Set `PUZZLE_DB=/path/to/file.csv.zst` to reuse a local copy, or `PUZZLE_FORCE=1` to rebuild.

## Stack

- [Vite](https://vite.dev) + React 19 + TypeScript
- [chess.js](https://github.com/jhlywa/chess.js) for all move legality, castling, en passant, promotion and check detection
- Custom responsive SVG/CSS board and a hand-built geometric SVG piece set (no image assets)
- Self-hosted fonts via Fontsource: Anton, Space Mono, Archivo
- Vitest for unit and data-pipeline tests
- No runtime dependencies beyond React and chess.js

## Project layout

```
scripts/build-puzzles.mjs   Lichess DB → validated, chunked puzzle pack
scripts/ensure-puzzles.mjs  build/dev guard that generates the pack when missing
shared/themes.json          theme bit order shared by the builder and the client
src/lib/puzzle.ts           tuple decoding, full-line validation, UCI helpers
src/lib/game.ts             pure puzzle state machine (select, move, opponent, hint, reveal…)
src/lib/rating.ts           Elo updates, progress model, localStorage load/save
src/lib/store.ts            manifest + lazy chunk loading and rating-aware selection
src/lib/themes.ts           theme decoding and poster labels
src/components/Board.tsx    grid board with tap targets, markers, slide/shake effects
src/components/Pieces.tsx   geometric SVG pieces
src/App.tsx                 app state, timers, masthead, panel, promo picker, ticker
src/styles.css              risograph poster design system and responsive rules
tests/                      unit tests + full-pack validation test
```

## Scripts

```bash
npm install
npm run dev       # generates the pack if missing, then Vite dev server on :3000
npm run build     # ensure pack → tsc --noEmit → vite build → dist/
npm run preview   # serve dist/ on :4173
npm test          # vitest run (the pack test is skipped until the pack exists)
npm run data      # rebuild the puzzle pack only
```

## Tests

`npm test` runs 57 tests in 5 files:

- `tests/puzzle.test.ts` — tuple decoding, multi-move rejection, illegal lines/FENs, UCI parsing, promotion matching, orientation helpers, theme bit masks.
- `tests/game.test.ts` — full playthrough, auto-replies, wrong-move undo, two-step hints, auto-hint on the second miss, reveal, castling, under-promotion, en passant + opponent promotion, Black-to-move puzzles, slot pips.
- `tests/rating.test.ts` — Elo expectations and deltas, streak/best streak, floors, storage normalisation, accuracy.
- `tests/store.test.ts` — manifest loading, rating-aware picking, seen/recent/exclude handling, pool recycling.
- `tests/pack.test.ts` — when `public/puzzles/` exists: checks pool size ≥ 30,000, the solver-move histogram, and replays **every** puzzle line in the pool to prove legality, castling, en passant and promotion coverage.

## Notes

- Rating and history live only in this browser's `localStorage` under `zugzwang.progress.v1`; **Reset progress** clears them.
- The build needs Node ≥ 22.15 for built-in zstd decompression (Vercel's current Node 24/26 runtimes qualify).
- Puzzles are CC0 from Lichess. Play well.
