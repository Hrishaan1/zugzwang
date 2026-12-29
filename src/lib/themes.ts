import rawThemes from '../../shared/themes.json';

/** Keep in sync with scripts/build-puzzles.mjs (bit order matters). */
export const ALL_THEMES: string[] = rawThemes as string[];

export function decodeThemeCode(code: string): string[] {
  if (!/^[0-9a-z]+$/i.test(code)) return [];
  const mask = parseInt(code, 36) || 0;
  const out: string[] = [];
  for (let i = 0; i < ALL_THEMES.length; i++) {
    if (mask & (1 << i)) out.push(ALL_THEMES[i]);
  }
  return out;
}

const LABELS: Record<string, string> = {
  mate: 'MATE',
  fork: 'FORK',
  pin: 'PIN',
  skewer: 'SKEWER',
  discoveredAttack: 'DISCOVERED ATTACK',
  doubleCheck: 'DOUBLE CHECK',
  deflection: 'DEFLECTION',
  attraction: 'ATTRACTION',
  clearance: 'CLEARANCE',
  interference: 'INTERFERENCE',
  xRayAttack: 'X-RAY ATTACK',
  trappedPiece: 'TRAPPED PIECE',
  quietMove: 'QUIET MOVE',
  defensiveMove: 'DEFENSE',
  promotion: 'PROMOTION',
  enPassant: 'EN PASSANT',
  castling: 'CASTLING',
  endgame: 'ENDGAME',
  middlegame: 'MIDDLEGAME',
  opening: 'OPENING',
  crushing: 'CRUSHING',
  advantage: 'ADVANTAGE',
  zugzwang: 'ZUGZWANG',
};

/** Order in which motifs are picked for the poster chips (most interesting first). */
const CHIP_ORDER = [
  'enPassant',
  'castling',
  'promotion',
  'zugzwang',
  'doubleCheck',
  'discoveredAttack',
  'xRayAttack',
  'interference',
  'clearance',
  'deflection',
  'attraction',
  'sacrifice',
  'fork',
  'pin',
  'skewer',
  'trappedPiece',
  'quietMove',
  'defensiveMove',
  'mateIn5',
  'mateIn4',
  'mateIn3',
  'mateIn2',
  'mate',
  'endgame',
  'middlegame',
  'opening',
  'crushing',
  'advantage',
];

export function isMateTheme(theme: string): boolean {
  return theme === 'mate' || /^mateIn\d+$/.test(theme);
}

export function hasMateTheme(themes: readonly string[]): boolean {
  return themes.some(isMateTheme);
}

export function themeLabel(theme: string, solverMoves: number): string {
  if (/^mateIn(\d+)$/.test(theme)) return `MATE IN ${theme.slice(6)}`;
  if (theme === 'mate') return `MATE IN ${solverMoves}`;
  return LABELS[theme] ?? theme.replace(/([A-Z])/g, ' $1').toUpperCase();
}

/** Pick up to `max` human labels to show as poster chips. */
export function displayThemes(themes: readonly string[], solverMoves: number, max = 3): string[] {
  const ranked = [...themes].sort((a, b) => {
    const ia = CHIP_ORDER.indexOf(a);
    const ib = CHIP_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  const labels: string[] = [];
  for (const t of ranked) {
    if (isMateTheme(t) && labels.some((l) => l.startsWith('MATE IN'))) continue;
    labels.push(themeLabel(t, solverMoves));
    if (labels.length >= max) break;
  }
  return labels;
}

/** The big line on the poster: "MATE IN 3" or "FIND THE WIN". */
export function headlineFor(themes: readonly string[], solverMoves: number): string {
  return hasMateTheme(themes) ? `MATE IN ${solverMoves}` : 'FIND THE WIN';
}
