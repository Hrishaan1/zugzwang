#!/usr/bin/env node
/**
 * Build the Zugzwang puzzle pack from the Lichess open puzzle database (CC0).
 *
 *   https://database.lichess.org/lichess_db_puzzle.csv.zst
 *
 * The script streams the compressed CSV, keeps only puzzles where the solver
 * has to find at least TWO moves, verifies every move of every kept line with
 * chess.js, trims the result into a balanced, high-quality set and writes
 * compact JSON chunks plus a manifest into public/puzzles/.
 *
 * Usage:
 *   node scripts/build-puzzles.mjs                # download (cached), build
 *   PUZZLE_DB=/path/to/file.csv.zst node scripts/build-puzzles.mjs
 *   TARGET=60000 node scripts/build-puzzles.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'puzzles');
const THEMES = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared', 'themes.json'), 'utf8'));

const DB_URL = 'https://database.lichess.org/lichess_db_puzzle.csv.zst';
const CACHE_DIR = process.env.PUZZLE_CACHE_DIR || path.join(os.tmpdir(), 'zugzwang-cache');
const CACHE_FILE = path.join(CACHE_DIR, 'lichess_db_puzzle.csv.zst');

const TARGET = Number(process.env.TARGET || 60000);
const CHUNK_SIZE = 800;
const MIN_POPULARITY = 90;
const MIN_PLAYS = 150;
const MIN_RATING = 600;
const MAX_RATING = 2800;
const MIN_SOLVER_MOVES = 2; // hard rule: never mate-in-1
const MAX_PLIES = 16; // up to 8 solver moves

// Preferred mix. Keys are "solver moves". Anything that cannot be filled is
// back-filled with the best remaining puzzles from the other buckets.
const QUOTAS = [
  { maxSolverMoves: 2, want: Math.round(TARGET * 0.45) },
  { maxSolverMoves: 3, want: Math.round(TARGET * 0.3) },
  { maxSolverMoves: 4, want: Math.round(TARGET * 0.15) },
  { maxSolverMoves: 99, want: Math.round(TARGET * 0.1) },
];

const log = (...a) => console.log('[puzzles]', ...a);

// Best-first: popular, then most played, then rating (deterministic tie-break).
const cmpQuality = (a, b) => b.popularity - a.popularity || b.plays - a.plays || b.rating - a.rating || a.id.localeCompare(b.id);

/** How many candidates we keep in memory per solver-move bucket, and how many we want. */
function quotaFor(bucketKey) {
  return QUOTAS.find((q) => bucketKey <= q.maxSolverMoves) ?? QUOTAS[QUOTAS.length - 1];
}
function limitFor(bucketKey) {
  return Math.ceil(quotaFor(bucketKey).want * 1.5) + 1500;
}

function themeCode(themes) {
  let mask = 0;
  for (const t of themes) {
    const i = THEMES.indexOf(t);
    if (i >= 0) mask |= 1 << i;
  }
  return mask.toString(36);
}

async function downloadDb() {
  await fsp.mkdir(CACHE_DIR, { recursive: true });
  if (fs.existsSync(CACHE_FILE)) {
    const st = await fsp.stat(CACHE_FILE);
    if (st.size > 50_000_000) {
      log(`using cached database ${CACHE_FILE} (${(st.size / 1e6).toFixed(1)} MB)`);
      return CACHE_FILE;
    }
    await fsp.rm(CACHE_FILE, { force: true });
  }
  const part = `${CACHE_FILE}.part`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      log(`downloading ${DB_URL} (attempt ${attempt})…`);
      const res = await fetch(DB_URL, { redirect: 'follow' });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const expected = Number(res.headers.get('content-length') || 0);
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(part));
      const got = (await fsp.stat(part)).size;
      if (expected && got !== expected) throw new Error(`short download: ${got}/${expected} bytes`);
      if (got < 50_000_000) throw new Error(`suspiciously small database: ${got} bytes`);
      await fsp.rename(part, CACHE_FILE);
      log(`downloaded ${(got / 1e6).toFixed(1)} MB`);
      return CACHE_FILE;
    } catch (err) {
      log(`download failed: ${err.message}`);
      await fsp.rm(part, { force: true });
      if (attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  throw new Error('unreachable');
}

/** Validate a puzzle line with chess.js. Returns null when anything is off. */
export function validateLine(fen, uciMoves) {
  try {
    const chess = new Chess(fen);
    for (const uci of uciMoves) {
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci[4] : undefined,
      });
      if (!move) return null;
    }
    return chess;
  } catch {
    return null;
  }
}

async function main() {
  const dbPath = process.env.PUZZLE_DB || (await downloadDb());
  log(`reading ${dbPath}`);

  const started = Date.now();
  const buckets = new Map(); // key -> candidates[]
  const bucketFor = (solverMoves) => (solverMoves >= 5 ? 5 : solverMoves);
  let rows = 0;
  let candidates = 0;
  let invalid = 0;
  let lastLog = Date.now();

  const lineStream = fs.createReadStream(dbPath).pipe(zlib.createZstdDecompress());
  const rl = readline.createInterface({ input: lineStream, crlfDelay: Infinity });

  for await (const line of rl) {
    rows++;
    if (rows === 1) {
      if (!line.startsWith('PuzzleId,')) throw new Error(`unexpected header: ${line.slice(0, 80)}`);
      continue;
    }
    if (Date.now() - lastLog > 5000) {
      lastLog = Date.now();
      log(`scanned ${rows.toLocaleString()} rows, kept ${candidates.toLocaleString()} candidates`);
    }
    const c = line.split(',');
    if (c.length < 9) continue;
    const [id, fen, moves, ratingS, , popS, playsS, themesS, url] = c;
    const plies = moves ? moves.split(' ').length : 0;
    // Lichess lines start with the opponent's move and end with the solver's
    // move: 2 plies per solver move. A mate-in-1 line has 2 plies; we only
    // keep lines with two or more solver moves (4+ plies).
    if (plies % 2 !== 0) continue;
    const solverMoves = plies / 2;
    if (solverMoves < MIN_SOLVER_MOVES || plies > MAX_PLIES) continue;
    const rating = Number(ratingS);
    const popularity = Number(popS);
    const plays = Number(playsS);
    if (!(rating >= MIN_RATING && rating <= MAX_RATING)) continue;
    if (!(popularity >= MIN_POPULARITY && plays >= MIN_PLAYS)) continue;

    // Cheap row-level filters only. Keep a bounded best-first shortlist per
    // bucket so memory stays small; the (slower) chess.js line validation is
    // done after sorting, on the puzzles that actually make the cut.
    candidates++;
    const key = bucketFor(solverMoves);
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push({ id, fen, uci: moves, rating, popularity, plays, themes: themesS, solverMoves, plies });
    const limit = limitFor(key);
    if (list.length > limit * 2) {
      list.sort(cmpQuality);
      list.length = limit;
    }
  }

  log(`scanned ${rows.toLocaleString()} rows in ${((Date.now() - started) / 1000).toFixed(1)}s — ${candidates.toLocaleString()} multi-move candidates passed the cheap filters`);
  log('shortlisted per solver-move bucket:', Object.fromEntries([...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => [k >= 5 ? '5+' : k, v.length])));

  // Best-first inside every bucket, trimmed to the in-memory limit.
  for (const [key, list] of buckets) {
    list.sort(cmpQuality);
    if (list.length > limitFor(key)) list.length = limitFor(key);
  }

  // Validate with chess.js only while filling the quotas.
  const validate = (p) => {
    if (validateLine(p.fen, p.uci.split(' ')) === null) {
      invalid++;
      return false;
    }
    return true;
  };
  const chosen = [];
  const chosenIds = new Set();
  const leftovers = [];
  let shortfall = 0;
  for (const [key, list] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
    const quota = quotaFor(key);
    let taken = 0;
    for (let i = 0; i < list.length; i++) {
      if (taken >= quota.want) {
        leftovers.push(list[i]);
        continue;
      }
      if (!validate(list[i])) continue;
      chosen.push(list[i]);
      chosenIds.add(list[i].id);
      taken++;
    }
    if (taken < quota.want) shortfall += quota.want - taken;
  }

  // Back-fill any shortfall with the best remaining puzzles (still multi-move).
  if (chosen.length < TARGET && leftovers.length) {
    leftovers.sort(cmpQuality);
    let filled = 0;
    for (let i = 0; i < leftovers.length && chosen.length < TARGET; i++) {
      if (chosenIds.has(leftovers[i].id)) continue;
      if (!validate(leftovers[i])) continue;
      chosen.push(leftovers[i]);
      chosenIds.add(leftovers[i].id);
      filled++;
    }
    log(`back-filled ${filled} puzzles from the remaining buckets`);
  }
  log(`validator rejected ${invalid} candidate lines; shortfall before back-fill: ${shortfall}`);
  if (chosen.length < TARGET) log(`only ${chosen.length} puzzles available (target ${TARGET})`);

  // Expand theme strings into bit masks used by the client.
  for (const p of chosen) {
    p.themes = p.themes ? p.themes.split(' ').filter((t) => THEMES.includes(t)) : [];
  }

  // Sort by rating so chunks are tight rating bands; shuffle ties deterministically.
  chosen.sort((a, b) => a.rating - b.rating || a.id.localeCompare(b.id));
  const poolSize = chosen.length;
  const chunkCount = Math.ceil(poolSize / CHUNK_SIZE);

  await fsp.mkdir(OUT_DIR, { recursive: true });
  for (const f of await fsp.readdir(OUT_DIR)) {
    if (/^c\d+\.json$/.test(f) || f === 'manifest.json') await fsp.rm(path.join(OUT_DIR, f));
  }

  const chunks = [];
  let totalBytes = 0;
  for (let ci = 0; ci < chunkCount; ci++) {
    const slice = chosen.slice(ci * CHUNK_SIZE, (ci + 1) * CHUNK_SIZE);
    const tuples = slice.map((p) => [p.id, p.fen, p.uci, p.rating, themeCode(p.themes)]);
    const body = JSON.stringify(tuples);
    totalBytes += body.length;
    await fsp.writeFile(path.join(OUT_DIR, `c${String(ci).padStart(3, '0')}.json`), body);
    const ratings = slice.map((p) => p.rating);
    chunks.push({
      n: slice.length,
      avg: Math.round(ratings.reduce((a, b) => a + b, 0) / slice.length),
      min: Math.min(...ratings),
      max: Math.max(...ratings),
    });
  }

  const countBy = (fn) => {
    const out = {};
    for (const p of chosen) {
      const k = fn(p);
      out[k] = (out[k] || 0) + 1;
    }
    return Object.fromEntries(Object.entries(out).sort((a, b) => Number(a[0]) - Number(b[0])));
  };
  const ratings = chosen.map((p) => p.rating);
  const manifest = {
    version: 1,
    name: 'Zugzwang puzzle pack',
    source: 'Lichess open puzzle database (https://database.lichess.org/#puzzles), CC0',
    sourceUrl: DB_URL,
    generatedAt: new Date().toISOString(),
    poolSize,
    chunkSize: CHUNK_SIZE,
    minSolverMoves: MIN_SOLVER_MOVES,
    filters: { minPopularity: MIN_POPULARITY, minPlays: MIN_PLAYS, ratingRange: [MIN_RATING, MAX_RATING], maxPlies: MAX_PLIES },
    sourceRows: rows - 1,
    qualifiedCandidates: candidates,
    solverMovesHistogram: countBy((p) => String(p.solverMoves)),
    pliesHistogram: countBy((p) => String(p.plies)),
    ratingRange: [Math.min(...ratings), Math.max(...ratings)],
    chunks,
  };
  await fsp.writeFile(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest));

  // Small stats file for the repo/README tooling (not shipped to the browser).
  await fsp.mkdir(path.join(ROOT, 'src', 'generated'), { recursive: true });
  await fsp.writeFile(path.join(ROOT, 'src', 'generated', 'pool-stats.json'), JSON.stringify(manifest, null, 2));

  log(`wrote ${poolSize.toLocaleString()} puzzles into ${chunkCount} chunks (${(totalBytes / 1e6).toFixed(2)} MB raw JSON)`);
  log('solver moves histogram:', manifest.solverMovesHistogram);
  log('plies histogram:', manifest.pliesHistogram);
  log(`rating range: ${manifest.ratingRange[0]}–${manifest.ratingRange[1]}`);
}

main().catch((err) => {
  console.error('[puzzles] FAILED:', err);
  process.exit(1);
});
