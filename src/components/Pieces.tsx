import type { Color } from 'chess.js';

/**
 * The Zugzwang piece set: chunky constructivist cut-outs.
 * White = paper fill + ink stroke. Black = ink fill + paper detail lines.
 * Geometry lives in a 100×100 box so pieces scale cleanly on every screen.
 */

const B = 'pc-body';
const D = 'pc-detail';

function geometry(type: string) {
  switch (type) {
    case 'p':
      return (
        <>
          <circle className={B} cx="50" cy="30" r="13" />
          <path className={B} d="M37 46 H63 L59 56 H41 Z" />
          <path className={B} d="M41 56 C44 66 39 74 34 83 H66 C61 74 56 66 59 56 Z" />
          <rect className={B} x="23" y="80" width="54" height="12" rx="4" />
        </>
      );
    case 'r':
      return (
        <>
          <path
            className={B}
            d="M27 84 L27 46 L32 40 L32 22 L40 22 L40 32 L45 32 L45 22 L55 22 L55 32 L60 32 L60 22 L68 22 L68 40 L73 46 L73 84 Z"
          />
          <rect className={B} x="25" y="56" width="50" height="9" rx="2" />
          <rect className={B} x="20" y="80" width="60" height="12" rx="4" />
        </>
      );
    case 'n':
      return (
        <>
          <path
            className={B}
            d="M30 84 C30 72 36 64 46 58 C41 55 37 50 35 44 L19 47 L18 39 L29 27 L39 34 L44 10 L55 22 C68 26 76 44 76 62 L76 84 Z"
          />
          <path className={D} d="M58 32 C66 42 68 56 68 72" fill="none" />
          <circle className={`${D} pc-dot`} cx="37" cy="37" r="2.6" />
          <rect className={B} x="24" y="80" width="56" height="12" rx="4" />
        </>
      );
    case 'b':
      return (
        <>
          <circle className={B} cx="50" cy="13" r="6.5" />
          <path className={B} d="M50 21 C62 29 69 39 69 50 C69 61 61 67 50 68 C39 67 31 61 31 50 C31 39 38 29 50 21 Z" />
          <path className={D} d="M50 37 L60 49" fill="none" />
          <path className={B} d="M38 74 H62 L70 82 H30 Z" />
          <rect className={B} x="32" y="64" width="36" height="10" rx="3" />
          <rect className={B} x="21" y="80" width="58" height="12" rx="4" />
        </>
      );
    case 'q':
      return (
        <>
          <circle className={B} cx="23" cy="25" r="5.5" />
          <circle className={B} cx="37" cy="17" r="5.5" />
          <circle className={B} cx="50" cy="13" r="5.5" />
          <circle className={B} cx="63" cy="17" r="5.5" />
          <circle className={B} cx="77" cy="25" r="5.5" />
          <path className={B} d="M23 30 L34 52 L50 26 L66 52 L77 30 L71 62 H29 Z" />
          <path className={B} d="M37 70 H63 C66 76 70 79 72 82 H28 C30 79 34 76 37 70 Z" />
          <rect className={B} x="28" y="60" width="44" height="10" rx="3" />
          <rect className={B} x="21" y="80" width="58" height="12" rx="4" />
        </>
      );
    case 'k':
      return (
        <>
          <path className={B} d="M44 4 H56 V11 H63 V22 H56 V29 H44 V22 H37 V11 H44 Z" />
          <path className={B} d="M50 27 C41 27 35 32 34 40 C26 43 23 51 28 58 H72 C77 51 74 43 66 40 C65 32 59 27 50 27 Z" />
          <path className={B} d="M36 58 H64 C62 66 60 72 63 82 H37 C40 72 38 66 36 58 Z" />
          <path className={D} d="M50 62 V76" fill="none" />
          <rect className={B} x="21" y="80" width="58" height="12" rx="4" />
        </>
      );
    default:
      return null;
  }
}

export function Piece({ type, color }: { type: string; color: Color }) {
  return (
    <svg
      className={`piece-svg pc-${color}`}
      viewBox="0 0 100 100"
      aria-hidden="true"
      focusable="false"
      data-piece={`${color}${type}`}
    >
      <g>{geometry(type)}</g>
    </svg>
  );
}
