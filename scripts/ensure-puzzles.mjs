#!/usr/bin/env node
/**
 * Make sure the generated puzzle pack exists before dev/build.
 * If it is missing (fresh clone / Vercel build), run the full pipeline.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'puzzles');
const manifestPath = path.join(OUT_DIR, 'manifest.json');

function packIsComplete() {
  if (process.env.PUZZLE_FORCE === '1') return false;
  if (!fs.existsSync(manifestPath)) return false;
  try {
    const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!m.poolSize || !Array.isArray(m.chunks) || m.chunks.length === 0) return false;
    for (let i = 0; i < m.chunks.length; i++) {
      if (!fs.existsSync(path.join(OUT_DIR, `c${String(i).padStart(3, '0')}.json`))) return false;
    }
    return true;
  } catch {
    return false;
  }
}

if (packIsComplete()) {
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  console.log(`[puzzles] pack ready: ${m.poolSize.toLocaleString()} multi-move puzzles in ${m.chunks.length} chunks`);
} else {
  console.log('[puzzles] pack missing — running scripts/build-puzzles.mjs');
  const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build-puzzles.mjs')], {
    stdio: 'inherit',
    cwd: ROOT,
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
}
