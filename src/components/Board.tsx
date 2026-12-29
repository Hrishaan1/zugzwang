import { useMemo, type CSSProperties } from 'react';
import { Chess, type Color, type Square } from 'chess.js';
import { displaySquares, squareToDisplay } from '../lib/puzzle';
import { PIECE_NAME } from '../lib/game';
import { Piece } from './Pieces';

interface BoardProps {
  fen: string;
  orientation: Color;
  selected: Square | null;
  /** Destinations for the selected piece: square → isCapture. */
  targets: Map<Square, boolean>;
  lastMove: { from: Square; to: Square } | null;
  /** Bump to replay the slide animation of the piece on lastMove.to. */
  lastMoveKey: number;
  hint: { from?: Square; to?: Square } | null;
  wrong: { from: Square; to: Square } | null;
  /** Bump to replay the shake animation of a wrong attempt. */
  wrongKey: number;
  checkSquare: Square | null;
  interactive: boolean;
  onSquareClick: (square: Square) => void;
}

interface PlacedPiece {
  type: string;
  color: Color;
  square: Square;
  col: number;
  row: number;
}

const COORDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

export function Board({
  fen,
  orientation,
  selected,
  targets,
  lastMove,
  lastMoveKey,
  hint,
  wrong,
  wrongKey,
  checkSquare,
  interactive,
  onSquareClick,
}: BoardProps) {
  const pieces = useMemo<PlacedPiece[]>(() => {
    const chess = new Chess(fen);
    const out: PlacedPiece[] = [];
    for (const row of chess.board()) {
      for (const cell of row) {
        if (!cell) continue;
        const square = cell.square as Square;
        const { col, row: r } = squareToDisplay(square, orientation);
        out.push({ type: cell.type, color: cell.color, square, col, row: r });
      }
    }
    return out;
  }, [fen, orientation]);

  const squares = useMemo(() => displaySquares(orientation), [orientation]);
  const lastFrom = lastMove ? squareToDisplay(lastMove.from, orientation) : null;
  const lastTo = lastMove ? squareToDisplay(lastMove.to, orientation) : null;
  const files = orientation === 'w' ? COORDS : [...COORDS].reverse();
  const ranks = orientation === 'w' ? ['8', '7', '6', '5', '4', '3', '2', '1'] : ['1', '2', '3', '4', '5', '6', '7', '8'];

  return (
    <div
      className={`board ${interactive ? 'is-live' : 'is-locked'}`}
      data-orientation={orientation}
      data-selected={selected ?? ''}
      role="group"
      aria-label={`Chess board. ${orientation === 'w' ? 'White' : 'Black'} at the bottom.`}
    >
      {squares.map((sq) => {
        const { col, row } = squareToDisplay(sq, orientation);
        const dark = (col + row) % 2 === 1;
        const isSelected = selected === sq;
        const isLast = Boolean(lastMove && (lastMove.from === sq || lastMove.to === sq));
        const isTarget = targets.has(sq);
        const isCapture = targets.get(sq) === true;
        const isHintFrom = hint?.from === sq;
        const isHintTo = hint?.to === sq;
        const isWrong = Boolean(wrong && (wrong.from === sq || wrong.to === sq));
        const isCheck = checkSquare === sq;
        const piece = pieces.find((p) => p.square === sq);
        const classes = [
          'sq',
          dark ? 'sq-dark' : 'sq-light',
          isSelected && 'sq-selected',
          isLast && (sq === lastMove?.from ? 'sq-last-from' : 'sq-last-to'),
          isTarget && (isCapture ? 'sq-capture' : 'sq-target'),
          isCheck && 'sq-check',
        ]
          .filter(Boolean)
          .join(' ');
        const label = piece
          ? `${sq}, ${piece.color === 'w' ? 'white' : 'black'} ${PIECE_NAME[piece.type]}`
          : `${sq}, empty${isTarget ? ', legal move' : ''}`;
        return (
          <button
            key={sq}
            type="button"
            className={classes}
            data-square={sq}
            aria-label={label}
            aria-pressed={isSelected}
            tabIndex={0}
            onClick={() => onSquareClick(sq)}
          >
            {isLast && <span className={`fx fx-last ${sq === lastMove?.from ? 'fx-last-from' : 'fx-last-to'}`} aria-hidden="true" />}
            {isHintFrom && <span key={`hf-${hint?.from}-${hint?.to ?? ''}`} className="fx fx-hint-from" aria-hidden="true" />}
            {isHintTo && <span key={`ht-${hint?.to}`} className="fx fx-hint-to" aria-hidden="true" />}
            {isTarget && <span className={`fx ${isCapture ? 'fx-capture' : 'fx-target'}`} aria-hidden="true" />}
            {isCheck && <span className="fx fx-check" aria-hidden="true" />}
            {isWrong && <span key={`w-${wrongKey}`} className="fx fx-wrong" aria-hidden="true" />}
            {row === 7 && <span className="coord coord-file">{files[col]}</span>}
            {col === 0 && <span className="coord coord-rank">{ranks[row]}</span>}
          </button>
        );
      })}

      <div className="pieces" aria-hidden="true">
        {pieces.map((p) => {
          const sliding = lastMove?.to === p.square && lastTo !== null && lastFrom !== null;
          const dx = sliding && lastFrom ? lastFrom.col - lastTo!.col : 0;
          const dy = sliding && lastFrom ? lastFrom.row - lastTo!.row : 0;
          const style = {
            left: `${p.col * 12.5}%`,
            top: `${p.row * 12.5}%`,
            '--dx': dx,
            '--dy': dy,
          } as CSSProperties;
          return (
            <div
              key={`${p.square}:${p.color}${p.type}:${sliding ? lastMoveKey : 0}`}
              className={`piece ${sliding ? 'piece-slide' : ''}`}
              data-square={p.square}
              style={style}
            >
              <Piece type={p.type} color={p.color} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
