import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Square } from 'chess.js';
import { Board } from './components/Board';
import { Piece } from './components/Pieces';
import {
  COLOR_NAME,
  PROMO_NAME,
  cancelPromotion,
  checkSquareOf,
  choosePromotion,
  clickSquare,
  createGame,
  expectedMoveOf,
  moveSlotsOf,
  opponentReply,
  requestHint,
  revealSolution,
  targetsFor,
  undoWrongMove,
  type GameState,
  type PromoPiece,
} from './lib/game';
import {
  accuracyOf,
  applyOutcome,
  defaultProgress,
  loadProgress,
  saveProgress,
  START_RATING,
  type Outcome,
  type Progress,
} from './lib/rating';
import { PuzzleStore, type PuzzleManifest } from './lib/store';
import { displayThemes, headlineFor } from './lib/themes';

const OPPONENT_DELAY_MS = 360;
const WRONG_UNDO_MS = 640;

function Sparkline({ history }: { history: number[] }) {
  const points = history.length >= 2 ? history : [history[0] ?? START_RATING, history[0] ?? START_RATING];
  const min = Math.min(...points) - 10;
  const max = Math.max(...points) + 10;
  const span = Math.max(1, max - min);
  const coords = points.map((v, i) => {
    const x = points.length === 1 ? 0 : (i / (points.length - 1)) * 100;
    const y = 26 - ((v - min) / span) * 22;
    return [Number(x.toFixed(2)), Number(y.toFixed(2))] as const;
  });
  const last = coords[coords.length - 1];
  return (
    <svg className="spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true" data-testid="sparkline">
      <polyline points={coords.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" vectorEffect="non-scaling-stroke" />
      <circle cx={last[0]} cy={last[1]} r="2.4" />
    </svg>
  );
}

function Masthead({ progress, manifest }: { progress: Progress; manifest: PuzzleManifest | null }) {
  return (
    <header className="masthead">
      <div className="brand">
        <span className="brand-tile" aria-hidden="true">
          <Piece type="n" color="w" />
        </span>
        <div className="brand-text">
          <span className="brand-word">ZUGZWANG</span>
          <span className="brand-sub">Unlimited chess tactics</span>
        </div>
      </div>
      <p className="masthead-note">
        No sign-up <span aria-hidden="true">✶</span> No daily limit <span aria-hidden="true">✶</span>{' '}
        {manifest ? `${manifest.poolSize.toLocaleString('en-US')} multi-move puzzles` : 'Multi-move puzzles only'}
      </p>
      <dl className="masthead-stats" aria-label="Your quick stats">
        <div>
          <dt>Rating</dt>
          <dd data-testid="masthead-rating">{progress.rating}</dd>
        </div>
        <div>
          <dt>Streak</dt>
          <dd data-testid="masthead-streak">{progress.streak}</dd>
        </div>
        <div>
          <dt>Solved</dt>
          <dd data-testid="masthead-solved">{progress.solved}</dd>
        </div>
      </dl>
    </header>
  );
}

const TICKER_ITEMS = [
  'NO DAILY LIMIT',
  'EVERY PUZZLE IS MULTI-MOVE',
  'NO SIGN-UP',
  'RATED IN YOUR BROWSER',
  'THE COMPULSION TO MOVE',
];

function Ticker({ poolSize }: { poolSize: number | null }) {
  const items = [
    ...(poolSize ? [`${poolSize.toLocaleString('en-US')} PUZZLES IN THE POOL`] : []),
    ...TICKER_ITEMS,
  ];
  const row = (
    <span className="ticker-row">
      {items.map((t) => (
        <span className="ticker-item" key={t}>
          <span className="ticker-star" aria-hidden="true">
            ✶
          </span>
          {t}
        </span>
      ))}
    </span>
  );
  return (
    <div className="ticker" aria-hidden="true">
      <div className="ticker-track">
        {row}
        {row}
      </div>
    </div>
  );
}

function PromoPicker({
  color,
  onPick,
  onCancel,
}: {
  color: 'w' | 'b';
  onPick: (p: PromoPiece) => void;
  onCancel: () => void;
}) {
  const options: PromoPiece[] = ['q', 'r', 'b', 'n'];
  return (
    <div className="promo" role="dialog" aria-label="Choose a promotion piece" data-testid="promo-picker">
      <p className="promo-title">Promote to</p>
      <div className="promo-options">
        {options.map((p) => (
          <button
            key={p}
            type="button"
            className="promo-btn"
            data-promo={p}
            aria-label={`Promote to ${PROMO_NAME[p]}`}
            onClick={() => onPick(p)}
          >
            <span className="promo-piece">
              <Piece type={p} color={color} />
            </span>
            <span className="promo-name">{PROMO_NAME[p]}</span>
          </button>
        ))}
      </div>
      <button type="button" className="promo-cancel" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

export default function App() {
  const storeRef = useRef<PuzzleStore | null>(null);
  if (!storeRef.current) storeRef.current = new PuzzleStore();
  const store = storeRef.current;

  const [progress, setProgress] = useState<Progress>(() => loadProgress());
  const progressRef = useRef(progress);
  const [manifest, setManifest] = useState<PuzzleManifest | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [bootNonce, setBootNonce] = useState(0);
  const [game, setGame] = useState<GameState | null>(null);
  const gameRef = useRef<GameState | null>(null);
  const runIdRef = useRef(0);
  const [loadingNext, setLoadingNext] = useState(false);
  const [nextError, setNextError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');

  const commitProgress = useCallback((next: Progress) => {
    progressRef.current = next;
    setProgress(next);
    saveProgress(next);
  }, []);

  const putGame = useCallback((next: GameState) => {
    gameRef.current = next;
    setGame(next);
  }, []);

  const recordOutcome = useCallback(
    (outcome: Outcome, g: GameState) => {
      const { progress: next } = applyOutcome(progressRef.current, {
        puzzleId: g.puzzle.id,
        puzzleRating: g.puzzle.rating,
        outcome,
      });
      commitProgress(next);
    },
    [commitProgress],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setBootError(null);
        const m = await store.init();
        if (cancelled) return;
        setManifest(m);
        const p = progressRef.current;
        const puzzle = await store.pick({ rating: p.rating, seen: p.seen, recent: p.recent });
        if (cancelled) return;
        runIdRef.current += 1;
        putGame(createGame(puzzle, runIdRef.current));
      } catch (err) {
        if (!cancelled) setBootError(err instanceof Error ? err.message : 'Something went wrong while loading puzzles.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [store, putGame, bootNonce]);

  const loadNext = useCallback(
    async (skipUnfinished: boolean) => {
      setLoadingNext(true);
      setNextError(null);
      try {
        const g = gameRef.current;
        if (skipUnfinished && g && g.phase !== 'solved' && g.phase !== 'revealed') {
          recordOutcome('skipped', g);
        }
        const p = progressRef.current;
        const puzzle = await store.pick({
          rating: p.rating,
          seen: p.seen,
          recent: p.recent,
          excludeId: g?.puzzle.id,
        });
        runIdRef.current += 1;
        putGame(createGame(puzzle, runIdRef.current));
      } catch (err) {
        setNextError(err instanceof Error ? err.message : 'Could not load the next puzzle.');
      } finally {
        setLoadingNext(false);
      }
    },
    [store, putGame, recordOutcome],
  );

  // The opponent answers from the line after a short beat.
  useEffect(() => {
    if (!game || game.phase !== 'opponent') return;
    const runId = game.runId;
    const timer = window.setTimeout(() => {
      const g = gameRef.current;
      if (!g || g.runId !== runId || g.phase !== 'opponent') return;
      const { state, finished } = opponentReply(g);
      putGame(state);
      if (finished) recordOutcome(finished, state);
    }, OPPONENT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [game?.phase, game?.runId, game?.step, game, putGame, recordOutcome]);

  // A wrong legal move is shown, then taken back.
  useEffect(() => {
    if (!game || game.phase !== 'wrong') return;
    const runId = game.runId;
    const timer = window.setTimeout(() => {
      const g = gameRef.current;
      if (!g || g.runId !== runId || g.phase !== 'wrong') return;
      putGame(undoWrongMove(g));
    }, WRONG_UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [game?.phase, game?.runId, game?.wrongKey, game, putGame]);

  const onSquareClick = useCallback(
    (square: Square) => {
      const g = gameRef.current;
      if (!g || g.phase !== 'solving') return;
      const { state, finished } = clickSquare(g, square, progressRef.current.rating);
      putGame(state);
      if (finished) recordOutcome(finished, state);
    },
    [putGame, recordOutcome],
  );

  const onPromote = useCallback(
    (piece: PromoPiece) => {
      const g = gameRef.current;
      if (!g || g.phase !== 'solving' || !g.promo) return;
      const { state, finished } = choosePromotion(g, piece, progressRef.current.rating);
      putGame(state);
      if (finished) recordOutcome(finished, state);
    },
    [putGame, recordOutcome],
  );

  const onCancelPromo = useCallback(() => {
    const g = gameRef.current;
    if (!g) return;
    putGame(cancelPromotion(g));
  }, [putGame]);

  const onHint = useCallback(() => {
    const g = gameRef.current;
    if (!g || g.phase !== 'solving') return;
    putGame(requestHint(g));
  }, [putGame]);

  const onReveal = useCallback(() => {
    const g = gameRef.current;
    if (!g || (g.phase !== 'solving' && g.phase !== 'opponent')) return;
    const { state, finished } = revealSolution(g, progressRef.current.rating);
    putGame(state);
    if (finished) recordOutcome(finished, state);
  }, [putGame, recordOutcome]);

  const onNext = useCallback(() => {
    const g = gameRef.current;
    const unfinished = Boolean(g && g.phase !== 'solved' && g.phase !== 'revealed');
    void loadNext(unfinished);
  }, [loadNext]);

  const onReset = useCallback(() => {
    if (typeof window !== 'undefined' && !window.confirm('Reset your rating, streak and history?')) return;
    commitProgress(defaultProgress());
    void loadNext(false);
  }, [commitProgress, loadNext]);

  // Derived view data. Hooks must run before any early return.
  const targets = useMemo(() => (game ? targetsFor(game) : new Map<Square, boolean>()), [game]);
  const checkSquare = useMemo(() => (game ? checkSquareOf(game) : null), [game]);
  const expected = game ? expectedMoveOf(game) : null;
  const hint = useMemo(() => {
    if (!game || game.phase !== 'solving' || game.hintLevel === 0 || !expected) return null;
    return game.hintLevel >= 2 ? { from: expected.from, to: expected.to } : { from: expected.from };
  }, [game, expected]);
  const slots = useMemo(() => (game ? moveSlotsOf(game) : []), [game]);
  const themes = useMemo(
    () => (game ? displayThemes(game.puzzle.themes, game.puzzle.solverMoves, 3) : []),
    [game],
  );

  // Keep the live region text in sync with the feedback line.
  const feedbackText = game?.feedback.text ?? '';
  useEffect(() => {
    setAnnounce(feedbackText);
  }, [feedbackText, game?.runId]);

  if (!game) {
    return (
      <div className="app app-boot">
        <Masthead progress={progress} manifest={manifest} />
        <main className="boot">
          {bootError ? (
            <div className="boot-card" role="alert">
              <p className="boot-kicker">The board is stuck</p>
              <h1 className="boot-title">COULD NOT LOAD THE PUZZLES</h1>
              <p className="boot-text">{bootError}</p>
              <button type="button" className="btn btn-primary" onClick={() => setBootNonce((n) => n + 1)}>
                Try again
              </button>
            </div>
          ) : (
            <div className="boot-card" role="status" aria-live="polite">
              <p className="boot-kicker">Unlimited chess tactics</p>
              <h1 className="boot-title">
                SHUFFLING
                <br />
                THE DECK
              </h1>
              <div className="boot-bar" aria-hidden="true">
                <span />
              </div>
              <p className="boot-text">Setting the board with multi-move puzzles near your rating.</p>
            </div>
          )}
        </main>
        <Ticker poolSize={manifest?.poolSize ?? null} />
      </div>
    );
  }

  const puzzle = game.puzzle;
  const solverColor = puzzle.solverColor;
  const finished = game.phase === 'solved' || game.phase === 'revealed';
  const interactive = game.phase === 'solving' && !game.promo && !loadingNext;
  const canHint = game.phase === 'solving' && game.hintLevel < 2;
  const canReveal = game.phase === 'solving' || game.phase === 'opponent';
  const accuracy = accuracyOf(progress);
  const deltaLabel = game.delta === null ? '' : `${game.delta > 0 ? '+' : ''}${game.delta}`;
  const headline = headlineFor(puzzle.themes, puzzle.solverMoves);
  const chips = themes.length ? themes : ['TACTICS'];
  const doneCount = slots.filter((s) => s === 'done').length;

  return (
    <div className="app" data-phase={game.phase} data-run-id={game.runId}>
      <Masthead progress={progress} manifest={manifest} />

      <main className="stage">
        <section className="board-col" aria-label="Puzzle board">
          <div className="ribbon">
            <span className="ribbon-id">Puzzle No. {puzzle.id}</span>
            <span className="ribbon-sep" aria-hidden="true">
              ✶
            </span>
            <span className="ribbon-rating">Rated {puzzle.rating}</span>
            <span className="ribbon-sep" aria-hidden="true">
              ✶
            </span>
            <span className="ribbon-moves">
              {puzzle.solverMoves} moves for {COLOR_NAME[solverColor]}
            </span>
          </div>

          <div className={`board-shell ${finished ? 'is-finished' : ''}`} data-puzzle-id={puzzle.id}>
            <Board
              fen={game.fen}
              orientation={solverColor}
              selected={game.selected}
              targets={targets}
              lastMove={game.lastMove}
              lastMoveKey={game.lastMoveKey}
              hint={hint}
              wrong={game.wrong}
              wrongKey={game.wrongKey}
              checkSquare={checkSquare}
              interactive={interactive}
              onSquareClick={onSquareClick}
            />

            {game.promo && (
              <PromoPicker color={solverColor} onPick={onPromote} onCancel={onCancelPromo} />
            )}

            {finished && (
              <div key={`${game.runId}-${game.phase}`} className={`stamp stamp-${game.phase}`} aria-hidden="true">
                <span className="stamp-word">{game.phase === 'solved' ? 'SOLVED' : 'REVEALED'}</span>
                <span className="stamp-sub">
                  {deltaLabel} rating
                </span>
              </div>
            )}
          </div>

          <ol className="move-track" aria-label="Moves to find">
            {slots.map((status, i) => (
              <li key={i} className={`slot slot-${status}`} data-slot={status}>
                <span className="slot-num">{i + 1}</span>
                <span className="slot-word">{status === 'done' ? 'Found' : status === 'now' ? 'To find' : 'Next'}</span>
              </li>
            ))}
          </ol>
        </section>

        <aside className="panel" aria-label="Puzzle controls">
          <div className="panel-head">
            <p className="kicker">
              {COLOR_NAME[solverColor]} to move <span aria-hidden="true">/</span> find {puzzle.solverMoves} moves
            </p>
            <h1 className="headline" data-testid="headline">
              {headline}
            </h1>
            <ul className="chips" aria-label="Puzzle themes">
              {chips.map((c) => (
                <li key={c} className="chip">
                  {c}
                </li>
              ))}
            </ul>
          </div>

          <div className={`feedback feedback-${game.feedback.kind}`} role="status" aria-live="polite" data-testid="feedback">
            <span className="feedback-mark" aria-hidden="true">
              {game.feedback.kind === 'good' ? '✓' : game.feedback.kind === 'bad' ? '!' : game.feedback.kind === 'hint' ? '?' : '→'}
            </span>
            <span className="feedback-text">{game.feedback.text}</span>
          </div>

          <div className="moves-bar">
            <span className="moves-label">Your moves</span>
            <span className="moves-count" data-testid="moves-count">
              {doneCount} / {puzzle.solverMoves} found
            </span>
          </div>

          <div className="actions">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onHint}
              disabled={!canHint || loadingNext}
              data-testid="hint-btn"
            >
              <span className="btn-small">Hint</span>
              <span className="btn-big">{game.hintLevel === 0 ? 'Nudge' : `${game.hintLevel}/2 used`}</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onReveal}
              disabled={!canReveal || loadingNext}
              data-testid="reveal-btn"
            >
              <span className="btn-small">Solution</span>
              <span className="btn-big">Show line</span>
            </button>
            <button
              type="button"
              className={`btn btn-primary ${finished ? 'btn-next-ready' : ''}`}
              onClick={onNext}
              disabled={loadingNext}
              data-testid="next-btn"
            >
              <span className="btn-small">{finished ? 'Up next' : 'Skip it'}</span>
              <span className="btn-big">{loadingNext ? 'Dealing…' : 'Next puzzle'} →</span>
            </button>
          </div>

          {nextError && (
            <p className="next-error" role="alert">
              {nextError}
            </p>
          )}

          <p className="how-to">
            Tap one of your pieces, then tap the square to move it. Play every move of the line — the opponent answers on
            their own. Promotions ask which piece you want.
          </p>

          <section className="scorecard" aria-label="Your progress">
            <div className="score-top">
              <div className="score-main">
                <span className="score-label">Your rating</span>
                <span className="score-value" data-testid="rating">
                  {progress.rating}
                </span>
              </div>
              {game.delta !== null && !loadingNext && (
                <span
                  key={`${game.runId}-${game.delta}`}
                  className={`score-delta ${game.delta >= 0 ? 'is-up' : 'is-down'}`}
                  data-testid="rating-delta"
                >
                  {deltaLabel}
                </span>
              )}
              <div className="score-spark">
                <Sparkline history={progress.history} />
                <span className="score-spark-label">Last {Math.max(0, progress.history.length - 1)}</span>
              </div>
            </div>
            <dl className="score-grid">
              <div>
                <dt>Solved</dt>
                <dd data-testid="solved">{progress.solved}</dd>
              </div>
              <div>
                <dt>Accuracy</dt>
                <dd>{accuracy === null ? '—' : `${accuracy}%`}</dd>
              </div>
              <div>
                <dt>Best streak</dt>
                <dd>{progress.bestStreak}</dd>
              </div>
              <div>
                <dt>In the pool</dt>
                <dd>{manifest ? manifest.poolSize.toLocaleString('en-US') : '—'}</dd>
              </div>
            </dl>
            <p className="fine">
              Saved in this browser only. No account, no limits.{' '}
              <button type="button" className="link-btn" onClick={onReset} data-testid="reset-btn">
                Reset progress
              </button>
            </p>
          </section>
        </aside>
      </main>

      <Ticker poolSize={manifest?.poolSize ?? null} />

      <footer className="colophon">
        <span>Zugzwang — a poster for people who like being stuck on purpose.</span>
        <span>
          Puzzles: Lichess open puzzle database, CC0. Built with chess.js. Every puzzle in the pool needs two or more
          moves.
        </span>
      </footer>

      <div className="sr-only" aria-live="polite" data-testid="announcer">
        {announce}
      </div>
    </div>
  );
}
