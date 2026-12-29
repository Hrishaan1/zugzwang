import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Square } from 'chess.js';
import { Board } from './components/Board';
import { Piece } from './components/Pieces';
import {
  cancelPromotion,
  checkSquareOf,
  choosePromotion,
  clickSquare,
  COLOR_NAME,
  createGame,
  expectedMoveOf,
  moveSlotsOf,
  opponentReply,
  PROMO_NAME,
  requestHint,
  revealSolution,
  targetsFor,
  undoWrongMove,
  type GameState,
  type PromoPiece,
} from './lib/game';
import type { Puzzle } from './lib/puzzle';
import {
  accuracyOf,
  applyOutcome,
  defaultProgress,
  loadProgress,
  saveProgress,
  type Outcome,
  type Progress,
} from './lib/rating';
import { PuzzleStore } from './lib/store';
import { displayThemes, headlineFor } from './lib/themes';

const OPPONENT_DELAY = 650;
const WRONG_DELAY = 900;

interface SolvedCard {
  outcome: Outcome;
  delta: number | null;
  prevRating: number;
  puzzle: Puzzle;
}

export default function App() {
  const storeRef = useRef<PuzzleStore | null>(null);
  if (!storeRef.current) storeRef.current = new PuzzleStore();
  const store = storeRef.current;

  const [progress, setProgress] = useState<Progress>(() => loadProgress());
  const progressRef = useRef(progress);
  progressRef.current = progress;

  const [game, setGame] = useState<GameState | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorText, setErrorText] = useState('');
  const [card, setCard] = useState<SolvedCard | null>(null);
  const [loadingNext, setLoadingNext] = useState(false);
  const [poolSize, setPoolSize] = useState<number | null>(null);
  const [sourceLabel, setSourceLabel] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);

  const runRef = useRef(0);
  const gameRef = useRef<GameState | null>(game);
  gameRef.current = game;
  const cardRef = useRef<SolvedCard | null>(card);
  cardRef.current = card;
  const nextBtnRef = useRef<HTMLButtonElement | null>(null);

  function updateProgress(next: Progress) {
    progressRef.current = next;
    setProgress(next);
    saveProgress(next);
  }

  /** Apply a finished attempt (solved/revealed) and store the result card. */
  const finish = useCallback((state: GameState) => {
    const outcome = state.outcome;
    if (!outcome) return;
    const prev = progressRef.current;
    const { progress: next, delta } = applyOutcome(prev, {
      puzzleId: state.puzzle.id,
      puzzleRating: state.puzzle.rating,
      outcome,
    });
    progressRef.current = next;
    setProgress(next);
    saveProgress(next);
    setCard({ outcome, delta, prevRating: prev.rating, puzzle: state.puzzle });
  }, []);

  /** Move to a fresh puzzle, avoiding recent ones (and the current one). */
  const loadNext = useCallback(
    async (excludeId?: string) => {
      setLoadingNext(true);
      try {
        if (!store.manifest) {
          const m = await store.init();
          setPoolSize(m.poolSize);
          setSourceLabel(m.source);
        }
        const p = progressRef.current;
        const puzzle = await store.pick({
          rating: p.rating,
          seen: p.seen,
          recent: p.recent,
          excludeId: excludeId ?? gameRef.current?.puzzle.id,
        });
        runRef.current += 1;
        const state = createGame(puzzle, runRef.current);
        gameRef.current = state;
        setGame(state);
        setCard(null);
        setStatus('ready');
      } catch (err) {
        setErrorText(err instanceof Error ? err.message : 'Something went wrong while loading puzzles.');
        setStatus('error');
      } finally {
        setLoadingNext(false);
      }
    },
    [store],
  );

  // Initial load.
  useEffect(() => {
    void loadNext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Opponent reply timer: runs after a correct solver move while phase === 'opponent'.
  useEffect(() => {
    if (!game || game.phase !== 'opponent') return;
    const runId = game.runId;
    const timer = window.setTimeout(() => {
      const cur = gameRef.current;
      if (!cur || cur.runId !== runId || cur.phase !== 'opponent') return;
      const t = opponentReply(cur);
      gameRef.current = t.state;
      setGame(t.state);
    }, OPPONENT_DELAY);
    return () => window.clearTimeout(timer);
  }, [game]);

  // Wrong move timer: show the move briefly, then undo it.
  useEffect(() => {
    if (!game || game.phase !== 'wrong') return;
    const runId = game.runId;
    const timer = window.setTimeout(() => {
      const cur = gameRef.current;
      if (!cur || cur.runId !== runId || cur.phase !== 'wrong') return;
      const next = undoWrongMove(cur);
      gameRef.current = next;
      setGame(next);
    }, WRONG_DELAY);
    return () => window.clearTimeout(timer);
  }, [game]);

  // A finished attempt updates rating/progress exactly once.
  useEffect(() => {
    if (!game || !game.outcome || game.phase !== 'solved' && game.phase !== 'revealed') return;
    if (cardRef.current && cardRef.current.puzzle.id === game.puzzle.id) return;
    finish(game);
  }, [game, finish]);

  // Keyboard: N or Enter for the next puzzle once finished.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const cur = gameRef.current;
      if (!cur || !cardRef.current) return;
      if (e.key === 'Enter' || e.key === 'n' || e.key === 'N') {
        if (document.activeElement instanceof HTMLButtonElement) return;
        e.preventDefault();
        void loadNext();
      }
      if (e.key === 'Escape') {
        setConfirmReset(false);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [loadNext]);

  const apply = useCallback((t: { state: GameState; finished: Outcome | null }) => {
    gameRef.current = t.state;
    setGame(t.state);
  }, []);

  const onSquareClick = useCallback(
    (square: Square) => {
      const cur = gameRef.current;
      if (!cur) return;
      apply(clickSquare(cur, square, progressRef.current.rating));
    },
    [apply],
  );

  const onPromo = useCallback(
    (piece: PromoPiece) => {
      const cur = gameRef.current;
      if (!cur) return;
      apply(choosePromotion(cur, piece, progressRef.current.rating));
    },
    [apply],
  );

  const onHint = useCallback(() => {
    const cur = gameRef.current;
    if (!cur) return;
    const next = requestHint(cur);
    if (next !== cur) apply({ state: next, finished: null });
  }, [apply]);

  const onReveal = useCallback(() => {
    const cur = gameRef.current;
    if (!cur) return;
    apply(revealSolution(cur, progressRef.current.rating));
  }, [apply]);

  const onNext = useCallback(() => {
    void loadNext();
  }, [loadNext]);

  const onReset = useCallback(() => {
    setConfirmReset(false);
    const fresh = defaultProgress();
    updateProgress(fresh);
    void loadNext();
  }, [loadNext]);

  // Move focus to "Next puzzle" when a puzzle is finished (only if nothing else is focused).
  useEffect(() => {
    if (card && document.activeElement === document.body && nextBtnRef.current) {
      nextBtnRef.current.focus({ preventScroll: true });
    }
  }, [card]);

  if (status === 'loading' || !game) {
    if (status === 'error') {
      return (
        <div className="app app-center">
          <div className="stripes" aria-hidden="true" />
          <main className="error-panel">
            <p className="kicker">POSTER OUT OF PRINT</p>
            <h1 className="error-title">The puzzle pack did not load.</h1>
            <p className="error-text">{errorText}</p>
            <button type="button" className="btn btn-primary" onClick={() => void loadNext()}>
              Try again
            </button>
          </main>
        </div>
      );
    }
    return (
      <div className="app app-center">
        <div className="stripes" aria-hidden="true" />
        <main className="loading-panel" aria-live="polite">
          <p className="kicker">UNLIMITED TACTICS · NO SIGN-UP · NO DAILY LIMIT</p>
          <h1 className="masthead">
            <span className="masthead-zug">ZUG</span>
            <span className="masthead-zwang">ZWANG</span>
            <span className="masthead-dot">.</span>
          </h1>
          <p className="loading-text">Rolling out the poster…</p>
        </main>
      </div>
    );
  }

  const puzzle = game.puzzle;
  const orientation = puzzle.solverColor;
  const targets = targetsFor(game);
  const hint = hintOf(game);
  const slots = moveSlotsOf(game);
  const themes = displayThemes(puzzle.themes, puzzle.solverMoves);
  const headline = headlineFor(puzzle.themes, puzzle.solverMoves);
  const finished = game.phase === 'solved' || game.phase === 'revealed';
  const interactive = game.phase === 'solving' && !game.promo;
  const checkSquare = checkSquareOf(game);
  const toMoveColor = game.phase === 'opponent' ? 'w' : puzzle.solverColor;

  return (
    <div className="app" data-phase={game.phase}>
      <div className="stripes" aria-hidden="true" />

      <header className="masthead-row">
        <a className="wordmark" href="/" aria-label="Zugzwang — new puzzle">
          ZUGZWANG<span>.</span>
        </a>
        <div className="masthead-stats" aria-label="Your record">
          <div className="stat">
            <span className="stat-label">RATING</span>
            <span className="stat-value" data-testid="masthead-rating">
              {progress.rating}
            </span>
          </div>
          <div className="stat stat-hide-sm">
            <span className="stat-label">STREAK</span>
            <span className="stat-value" data-testid="masthead-streak">
              {progress.streak}
            </span>
          </div>
          <div className="stat">
            <span className="stat-label">SOLVED</span>
            <span className="stat-value" data-testid="masthead-solved">
              {progress.solved}
            </span>
          </div>
        </div>
      </header>

      <main className="layout">
        <section className="board-col" aria-label="Puzzle board">
          <div className="board-shell" data-puzzle-id={puzzle.id}>
            <div className="board-topline" aria-hidden="true">
              <span>{puzzle.solverColor === 'w' ? 'YOU ARE WHITE' : 'YOU ARE BLACK'}</span>
              <span>No. {puzzle.id.toUpperCase()}</span>
            </div>
            <div className="board-frame">
              <Board
                fen={game.fen}
                orientation={orientation}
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
                <div className="promo-backdrop" role="presentation">
                  <div className="promo-picker" role="dialog" aria-modal="true" aria-label="Choose promotion piece" data-testid="promo-picker">
                    <p className="promo-title">PROMOTE TO</p>
                    <div className="promo-options">
                      {(['q', 'r', 'b', 'n'] as PromoPiece[]).map((p) => (
                        <button
                          key={p}
                          type="button"
                          className="promo-btn"
                          data-promo={p}
                          aria-label={`Promote to ${PROMO_NAME[p]}`}
                          onClick={() => onPromo(p)}
                        >
                          <Piece type={p} color={puzzle.solverColor} />
                          <span>{PROMO_NAME[p]}</span>
                        </button>
                      ))}
                    </div>
                    <button type="button" className="promo-cancel" onClick={() => apply({ state: cancelPromotion(gameRef.current ?? game), finished: null })}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="board-footer">
              <div className="turn-badge" data-turn={toMoveColor}>
                <span className="turn-dot" data-color={toMoveColor} aria-hidden="true" />
                <span>
                  {game.phase === 'opponent'
                    ? `${COLOR_NAME[toMoveColor]} is answering…`
                    : `You play ${COLOR_NAME[puzzle.solverColor]}`}
                </span>
              </div>
              <div className="moves-left" data-testid="moves-count">
                {slots.map((s, i) => (
                  <span key={i} className={`pip pip-${s}`} aria-hidden="true" />
                ))}
                <span className="moves-left-label">
                  {puzzle.solverMoves} move{puzzle.solverMoves === 1 ? '' : 's'}
                </span>
              </div>
            </div>
          </div>

          <div className={`feedback feedback-${game.feedback.kind}`} data-testid="feedback" aria-live="polite">
            {game.feedback.text}
          </div>
        </section>

        <aside className="info-col">
          <article className="poster" data-testid="poster">
            <header className="poster-head">
              <span className="kicker">SPECIAL ISSUE — TACTICS</span>
              <span className="poster-no">No. {puzzle.id.toUpperCase()}</span>
            </header>

            <h1 className="poster-headline" data-testid="headline">
              {headline.split(' ').map((word, i) => (
                <span key={i} className={i % 2 ? 'hl-outline' : 'hl-solid'}>
                  {word}
                </span>
              ))}
            </h1>

            <div className="poster-rating">
              <div className="poster-rating-main">
                <span className="poster-rating-label">PUZZLE RATING</span>
                <span className="poster-rating-value">{puzzle.rating}</span>
              </div>
              <div className="poster-rating-side">
                <span>{puzzle.solverMoves} moves to find</span>
                <span>You play {COLOR_NAME[puzzle.solverColor]}</span>
              </div>
            </div>

            <div className="poster-themes">
              {themes.length > 0 ? (
                themes.map((t, i) => (
                  <span key={t} className={`chip chip-${i}`}>
                    {t}
                  </span>
                ))
              ) : (
                <span className="chip chip-0">TACTICS</span>
              )}
            </div>

            <div className="poster-shapes" aria-hidden="true">
              <span className="shape shape-disc" />
              <span className="shape shape-line" />
              <span className="shape shape-cube" />
            </div>

            <footer className="poster-foot">
              <span>ZUGZWANG TACTICS POSTER</span>
              <span>{COLOR_NAME[puzzle.solverColor]} TO MOVE</span>
            </footer>
          </article>

          <div className="controls">
            {card ? (
              <div className={`result-card result-${card.outcome}`} data-testid="result-card">
                <div className="result-main">
                  <span className="result-stamp">
                    {card.outcome === 'clean' ? 'SOLVED' : card.outcome === 'hinted' ? 'SOLVED · HINT' : 'REVEALED'}
                  </span>
                  {card.delta !== null && (
                    <span className={`result-delta ${card.delta >= 0 ? 'delta-up' : 'delta-down'}`} data-testid="rating-delta">
                      {card.delta >= 0 ? '+' : ''}
                      {card.delta} rating
                    </span>
                  )}
                  <span className="result-rating">
                    {card.prevRating} → <strong>{progress.rating}</strong>
                  </span>
                </div>
                <button ref={nextBtnRef} type="button" className="btn btn-primary btn-next" data-testid="next-btn" onClick={onNext} disabled={loadingNext}>
                  {loadingNext ? 'Loading…' : 'Next puzzle'}
                </button>
              </div>
            ) : (
              <div className="controls-row">
                <button
                  type="button"
                  className="btn btn-ghost"
                  data-testid="hint-btn"
                  onClick={onHint}
                  disabled={game.phase !== 'solving' || game.hintLevel >= 2}
                >
                  Hint {game.hintLevel > 0 ? `(${game.hintLevel}/2)` : ''}
                </button>
                <button type="button" className="btn btn-ghost" data-testid="reveal-btn" onClick={onReveal} disabled={finished}>
                  Show solution
                </button>
              </div>
            )}
          </div>
        </aside>
      </main>

      <footer className="footer">
        <span className="footer-rating" data-testid="rating">
          Rating {progress.rating} · Peak {progress.peak} · {progress.solved} solved
          {accuracyOf(progress) !== null ? ` · ${accuracyOf(progress)}% accuracy` : ''}
        </span>
        <span className="footer-actions">
          <a className="footer-link" href="https://database.lichess.org/#puzzles" target="_blank" rel="noreferrer">
            Puzzles: Lichess (CC0)
          </a>
          {poolSize !== null && <span className="footer-pool">{poolSize.toLocaleString()} multi-move puzzles</span>}
          {confirmReset ? (
            <span className="reset-confirm">
              Reset rating &amp; progress?{' '}
              <button type="button" className="link-btn" onClick={onReset}>
                Yes, reset
              </button>{' '}
              <button type="button" className="link-btn" onClick={() => setConfirmReset(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <button type="button" className="link-btn" data-testid="reset-btn" onClick={() => setConfirmReset(true)}>
              Reset progress
            </button>
          )}
        </span>
      </footer>
    </div>
  );
}

/** Board hint overlay: step 1 shows the piece's square, step 2 also shows the target. */
function hintOf(game: GameState): { from?: Square; to?: Square } | null {
  if (game.phase !== 'solving' || game.hintLevel === 0) return null;
  const move = expectedMoveOf(game);
  if (!move) return null;
  return game.hintLevel === 1 ? { from: move.from } : { from: move.from, to: move.to };
}

// Re-export for tests/tools that import the default module.
export type { SolvedCard };
// Keep the import used in some build configurations.
void (null as unknown as CSSProperties);
