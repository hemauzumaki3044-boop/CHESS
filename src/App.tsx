import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';
import {
  ArrowLeftRight,
  Brain,
  Crown,
  Pencil,
  RotateCcw,
  Timer,
  Undo2,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { BoardEditorPanel, buildAndValidateCustomFen } from './components/BoardEditorPanel';
import { ChessBoard, type BoardPieceMap, type EditTool } from './components/ChessBoard';
import { EloPowerBar } from './components/EloPowerBar';
import { EvalBar } from './components/EvalBar';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import {
  ELO_DEFAULT,
  ELO_MAX,
  formatEvalScore,
  SPEED_MODES,
  StockfishService,
  type EngineAnalysis,
  type EngineSource,
  type SpeedMode,
} from './engine/stockfishService';
import { playMoveSound } from './utils/soundFx';

function getGameStatus(chess: Chess): string | null {
  if (chess.isCheckmate()) {
    const winner = chess.turn() === 'w' ? 'Black' : 'White';
    return `Checkmate · ${winner} wins`;
  }
  if (chess.isStalemate()) return 'Draw · Stalemate';
  if (chess.isThreefoldRepetition()) return 'Draw · Repetition';
  if (chess.isInsufficientMaterial()) return 'Draw · Insufficient material';
  if (chess.isDraw()) return 'Draw · 50-move rule';
  return null;
}

function uciToSan(fen: string, uci: string | null): string | null {
  if (!uci || uci.length < 4) return null;
  try {
    const clone = new Chess(fen);
    const move = clone.move({
      from: uci.slice(0, 2) as Square,
      to: uci.slice(2, 4) as Square,
      promotion: (uci[4] as PieceSymbol | undefined) ?? undefined,
    });
    return move ? move.san : null;
  } catch {
    return null;
  }
}

function snapshotBoardFromChess(chess: Chess): BoardPieceMap {
  const map: BoardPieceMap = new Map();
  const grid = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const cell = grid[r][c];
      if (cell) {
        map.set(cell.square, { color: cell.color, type: cell.type });
      }
    }
  }
  return map;
}

type MoveOrigin = 'manual' | 'auto';

export default function App() {
  const chessRef = useRef<Chess>(new Chess());
  const engineRef = useRef<StockfishService | null>(null);
  const autoPlayTimerRef = useRef<number | null>(null);
  const autoPlayPauseTimerRef = useRef<number | null>(null);
  const undoNoticeTimerRef = useRef<number | null>(null);
  const moveOriginsRef = useRef<MoveOrigin[]>([]);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [fen, setFen] = useState<string>(() => chessRef.current.fen());
  const [history, setHistory] = useState<Move[]>([]);
  const [playerSide, setPlayerSide] = useState<Color>('w');
  const [orientation, setOrientation] = useState<Color>('w');
  const [speedMode, setSpeedMode] = useState<SpeedMode>('bullet');
  const [elo, setElo] = useState<number>(ELO_DEFAULT);
  const eloRef = useRef<number>(ELO_DEFAULT);
  const [confirmedElo, setConfirmedElo] = useState<number | null>(null);
  const confirmedEloRef = useRef<number | null>(null);
  const [confirmedDepth, setConfirmedDepth] = useState<number | null>(null);
  const [autoPlay, setAutoPlay] = useState<boolean>(false);
  const [autoPlayPaused, setAutoPlayPaused] = useState<boolean>(false);
  const [undoNotice, setUndoNotice] = useState<string | null>(null);
  const [autoPromoteQueen, setAutoPromoteQueen] = useState<boolean>(true);
  const [muted, setMuted] = useState<boolean>(false);

  const [engineReady, setEngineReady] = useState<boolean>(false);
  const [engineLabel, setEngineLabel] = useState<string>('Stockfish 16');
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [analysis, setAnalysis] = useState<EngineAnalysis | null>(null);
  const [evalSnapshot, setEvalSnapshot] = useState<{ cp: number | null; mate: number | null }>({
    cp: 20,
    mate: null,
  });

  // Live Board Editor state
  const [editMode, setEditMode] = useState<boolean>(false);
  const [editBoard, setEditBoard] = useState<BoardPieceMap | null>(null);
  const [editTurn, setEditTurn] = useState<Color>('w');
  const [editTool, setEditTool] = useState<EditTool>('move-remove');
  const [editError, setEditError] = useState<string | null>(null);
  const [forceAnalyzeFen, setForceAnalyzeFen] = useState<string | null>(null);

  const [boardSize, setBoardSize] = useState<number>(320);

  // Measure the central board stage dynamically so board + eval bar never scroll or clip
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      // Reserve space for vertical EvalBar (28px + 10px gap) + tiny breathing room
      const availW = rect.width - 42;
      const availH = rect.height - 6;
      const next = Math.max(176, Math.floor(Math.min(availW, availH, 680)));
      setBoardSize(next);
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    window.addEventListener('resize', updateSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  // Initialize Stockfish Web Worker service with automatic fallback & default 2000 Elo
  useEffect(() => {
    const service = new StockfishService(
      {
        onReady: (_source: EngineSource, label: string) => {
          setEngineReady(true);
          setEngineLabel(label);
        },
        onStrengthConfirmed: (nextConfirmedElo: number, _source: EngineSource, label: string) => {
          const changed = confirmedEloRef.current !== nextConfirmedElo;
          confirmedEloRef.current = nextConfirmedElo;
          setConfirmedElo(nextConfirmedElo);
          setEngineLabel(label);
          if (changed) {
            setConfirmedDepth(null);
          }
        },
        onAnalysis: (result: EngineAnalysis) => {
          // Ignore stale results if FEN already changed
          if (result.fen !== chessRef.current.fen()) return;
          setAnalysis(result);
          if (
            result.depth > 0 &&
            confirmedEloRef.current !== null &&
            confirmedEloRef.current === eloRef.current
          ) {
            setConfirmedDepth(result.depth);
          }
          if (result.scoreCp !== null || result.scoreMate !== null) {
            setEvalSnapshot({ cp: result.scoreCp, mate: result.scoreMate });
          }
          if (result.isFinal) {
            setIsAnalyzing(false);
          }
        },
      },
      ELO_DEFAULT
    );

    engineRef.current = service;

    return () => {
      if (autoPlayTimerRef.current) {
        window.clearTimeout(autoPlayTimerRef.current);
      }
      if (autoPlayPauseTimerRef.current) {
        window.clearTimeout(autoPlayPauseTimerRef.current);
      }
      if (undoNoticeTimerRef.current) {
        window.clearTimeout(undoNoticeTimerRef.current);
      }
      service.destroy();
      engineRef.current = null;
    };
  }, []);

  const clearAutoPlayTimer = useCallback(() => {
    if (autoPlayTimerRef.current !== null) {
      window.clearTimeout(autoPlayTimerRef.current);
      autoPlayTimerRef.current = null;
    }
  }, []);

  const clearAutoPlayPause = useCallback(() => {
    if (autoPlayPauseTimerRef.current !== null) {
      window.clearTimeout(autoPlayPauseTimerRef.current);
      autoPlayPauseTimerRef.current = null;
    }
    setAutoPlayPaused(false);
  }, []);

  const pauseAutoPlayFor = useCallback((durationMs: number, noticeText?: string) => {
    if (autoPlayPauseTimerRef.current !== null) {
      window.clearTimeout(autoPlayPauseTimerRef.current);
    }
    setAutoPlayPaused(true);
    autoPlayPauseTimerRef.current = window.setTimeout(() => {
      autoPlayPauseTimerRef.current = null;
      setAutoPlayPaused(false);
    }, durationMs);

    if (noticeText) {
      if (undoNoticeTimerRef.current !== null) {
        window.clearTimeout(undoNoticeTimerRef.current);
      }
      setUndoNotice(noticeText);
      undoNoticeTimerRef.current = window.setTimeout(() => {
        undoNoticeTimerRef.current = null;
        setUndoNotice(null);
      }, 2200);
    }
  }, []);

  const commitMove = useCallback(
    (
      from: Square,
      to: Square,
      promotion?: PieceSymbol,
      origin: MoveOrigin = 'manual'
    ): boolean => {
      clearAutoPlayTimer();

      try {
        const move = chessRef.current.move({
          from,
          to,
          promotion: promotion ?? (autoPromoteQueen ? 'q' : undefined),
        });
        if (!move) return false;

        moveOriginsRef.current.push(origin);
        const nextFen = chessRef.current.fen();
        setForceAnalyzeFen(null);
        setFen(nextFen);
        setHistory(chessRef.current.history({ verbose: true }));
        setAnalysis(null);

        if (chessRef.current.inCheck()) {
          playMoveSound('check', muted);
        } else if (move.captured) {
          playMoveSound('capture', muted);
        } else {
          playMoveSound('move', muted);
        }
        return true;
      } catch {
        return false;
      }
    },
    [autoPromoteQueen, muted, clearAutoPlayTimer]
  );

  const handleBoardMove = useCallback(
    (from: Square, to: Square, promotion?: PieceSymbol): boolean =>
      commitMove(from, to, promotion, 'manual'),
    [commitMove]
  );

  // Derived board & turn state
  const turn = chessRef.current.turn();
  const isMyTurn = turn === playerSide;
  const shouldAnalyze = isMyTurn || forceAnalyzeFen === fen;
  const gameStatus = useMemo(() => {
    void fen;
    return getGameStatus(chessRef.current);
  }, [fen]);
  const isGameOver = gameStatus !== null;

  // Apply Stockfish Elo UCI options dynamically with strict stop -> setoption -> isready handshake
  const handleChangeElo = useCallback((nextElo: number) => {
    if (nextElo === eloRef.current) return;
    eloRef.current = nextElo;
    setElo(nextElo);
    setConfirmedDepth(null);
    setAnalysis(null);
    engineRef.current?.setElo(nextElo);
  }, []);

  // Auto-Analysis Trigger:
  // Pauses cleanly during Live Board Edit Mode.
  // Immediately analyzes whenever it's the player's turn OR right after exiting Edit Mode with Done.
  useEffect(() => {
    clearAutoPlayTimer();
    const service = engineRef.current;
    if (!service) return;

    if (editMode || isGameOver) {
      service.stop();
      setIsAnalyzing(false);
      setAnalysis(null);
      return;
    }

    if (shouldAnalyze) {
      service.setElo(elo);
      setIsAnalyzing(true);
      service.analyze(fen, SPEED_MODES[speedMode].movetime);
    } else {
      service.stop();
      setIsAnalyzing(false);
      setAnalysis(null);
    }
  }, [fen, shouldAnalyze, editMode, isGameOver, speedMode, elo, engineReady, clearAutoPlayTimer]);

  // Auto-Play My Move (200ms delay after Stockfish finalizes bestmove; respects 1.5s Smart Undo pause & Edit Mode)
  useEffect(() => {
    clearAutoPlayTimer();
    if (
      editMode ||
      !autoPlay ||
      autoPlayPaused ||
      !isMyTurn ||
      isGameOver ||
      !analysis ||
      !analysis.isFinal ||
      !analysis.from ||
      !analysis.to ||
      analysis.fen !== fen
    ) {
      return;
    }

    autoPlayTimerRef.current = window.setTimeout(() => {
      autoPlayTimerRef.current = null;
      // Strictly verify position, turn, and origin piece ownership so opponent pieces can never be moved automatically
      if (chessRef.current.fen() !== analysis.fen) return;
      if (chessRef.current.turn() !== playerSide) return;
      const fromSq = analysis.from as Square;
      const originPiece = chessRef.current.get(fromSq);
      if (!originPiece || originPiece.color !== playerSide) return;

      commitMove(
        fromSq,
        analysis.to as Square,
        (analysis.promotion as PieceSymbol | null) ?? undefined,
        'auto'
      );
    }, 200);

    return clearAutoPlayTimer;
  }, [
    editMode,
    autoPlay,
    autoPlayPaused,
    isMyTurn,
    isGameOver,
    analysis,
    fen,
    playerSide,
    commitMove,
    clearAutoPlayTimer,
  ]);

  // Actions
  const handleSelectSide = useCallback(
    (side: Color) => {
      clearAutoPlayTimer();
      clearAutoPlayPause();
      setForceAnalyzeFen(null);
      setPlayerSide(side);
      setOrientation(side);
    },
    [clearAutoPlayTimer, clearAutoPlayPause]
  );

  // Smart Turn Reverse (Undo):
  // When Auto-Play is ON and the engine just auto-replied after a mistaken opponent move,
  // pressing Undo once reverses BOTH the engine's auto-reply AND the mistaken opponent move,
  // then pauses Auto-Play for 1.5s so the user can input the correct move without interruption.
  const handleUndo = useCallback(() => {
    const hadPendingAutoPlay = autoPlayTimerRef.current !== null;
    clearAutoPlayTimer();

    const lastOrigin = moveOriginsRef.current[moveOriginsRef.current.length - 1];
    const firstUndone = chessRef.current.undo();
    if (!firstUndone) return;
    moveOriginsRef.current.pop();

    let reversedTwoPlies = false;
    if (autoPlay && lastOrigin === 'auto') {
      const remaining = chessRef.current.history({ verbose: true });
      const prevMove = remaining[remaining.length - 1];
      if (prevMove && prevMove.color !== playerSide) {
        const secondUndone = chessRef.current.undo();
        if (secondUndone) {
          moveOriginsRef.current.pop();
          reversedTwoPlies = true;
        }
      }
    }

    if (autoPlay) {
      const notice = reversedTwoPlies
        ? 'Smart Undo · Reversed 2 moves · Auto-Play paused 1.5s'
        : hadPendingAutoPlay || firstUndone.color !== playerSide
        ? 'Reversed move · Auto-Play paused 1.5s'
        : 'Auto-Play paused 1.5s';
      pauseAutoPlayFor(1500, notice);
    }

    const prevFen = chessRef.current.fen();
    setForceAnalyzeFen(null);
    setFen(prevFen);
    setHistory(chessRef.current.history({ verbose: true }));
    setAnalysis(null);
    playMoveSound('notify', muted);
  }, [autoPlay, playerSide, clearAutoPlayTimer, pauseAutoPlayFor, muted]);

  const handleReset = useCallback(() => {
    clearAutoPlayTimer();
    clearAutoPlayPause();
    moveOriginsRef.current = [];
    setForceAnalyzeFen(null);
    chessRef.current.reset();
    engineRef.current?.newGame();
    setFen(chessRef.current.fen());
    setHistory([]);
    setAnalysis(null);
    setConfirmedDepth(null);
    setUndoNotice(null);
    setEvalSnapshot({ cp: 20, mate: null });
    playMoveSound('notify', muted);
  }, [clearAutoPlayTimer, clearAutoPlayPause, muted]);

  const handleFlip = useCallback(() => {
    setOrientation((prev) => (prev === 'w' ? 'b' : 'w'));
  }, []);

  // Live Board Editor handlers
  const handleEnterEditMode = useCallback(() => {
    clearAutoPlayTimer();
    clearAutoPlayPause();
    engineRef.current?.stop();
    setIsAnalyzing(false);
    setAnalysis(null);
    setEditBoard(snapshotBoardFromChess(chessRef.current));
    setEditTurn(chessRef.current.turn());
    setEditTool('move-remove');
    setEditError(null);
    setEditMode(true);
    playMoveSound('notify', muted);
  }, [clearAutoPlayTimer, clearAutoPlayPause, muted]);

  const handleCancelEdit = useCallback(() => {
    setEditMode(false);
    setEditBoard(null);
    setEditError(null);
  }, []);

  const handleToggleEditMode = useCallback(() => {
    if (editMode) {
      handleCancelEdit();
    } else {
      handleEnterEditMode();
    }
  }, [editMode, handleCancelEdit, handleEnterEditMode]);

  const handleEditMovePiece = useCallback((from: Square, to: Square) => {
    setEditError(null);
    setEditBoard((prev) => {
      if (!prev) return prev;
      const piece = prev.get(from);
      if (!piece) return prev;
      const next = new Map(prev);
      next.delete(from);
      next.set(to, piece);
      return next;
    });
  }, []);

  const handleEditRemovePiece = useCallback((square: Square) => {
    setEditError(null);
    setEditBoard((prev) => {
      if (!prev || !prev.has(square)) return prev;
      const next = new Map(prev);
      next.delete(square);
      return next;
    });
  }, []);

  const handleEditTapSquare = useCallback(
    (square: Square) => {
      setEditError(null);
      setEditBoard((prev) => {
        if (!prev) return prev;
        const next = new Map(prev);
        const existing = next.get(square);

        if (editTool === 'move-remove') {
          if (existing) {
            next.delete(square);
          }
          return next;
        }

        if (existing && existing.color === editTool.color && existing.type === editTool.type) {
          next.delete(square);
        } else {
          next.set(square, { color: editTool.color, type: editTool.type });
        }
        return next;
      });
    },
    [editTool]
  );

  const handleEditClearBoard = useCallback(() => {
    setEditError(null);
    setEditBoard((prev) => {
      const next: BoardPieceMap = new Map();
      if (prev) {
        for (const [sq, p] of prev.entries()) {
          if (p.type === 'k') next.set(sq, p);
        }
      }
      return next;
    });
  }, []);

  const handleDoneEdit = useCallback(() => {
    if (!editBoard) {
      setEditMode(false);
      return;
    }

    const result = buildAndValidateCustomFen(editBoard, editTurn);
    if (!result.valid || !result.fen) {
      setEditError(result.error ?? 'Invalid board position.');
      return;
    }

    try {
      chessRef.current.load(result.fen);
    } catch {
      setEditError('Invalid FEN string. Check piece placement and turn.');
      return;
    }

    moveOriginsRef.current = [];
    clearAutoPlayTimer();
    clearAutoPlayPause();
    engineRef.current?.newGame();

    setHistory([]);
    setAnalysis(null);
    setConfirmedDepth(null);
    setUndoNotice(null);
    setEditError(null);
    setEditBoard(null);
    setEditMode(false);
    setForceAnalyzeFen(result.fen);
    setFen(result.fen);
    playMoveSound('notify', muted);
  }, [editBoard, editTurn, clearAutoPlayTimer, clearAutoPlayPause, muted]);

  const handleApplyBestMove = useCallback(() => {
    if (editMode || !analysis?.from || !analysis?.to || !shouldAnalyze || isGameOver) return;
    commitMove(
      analysis.from as Square,
      analysis.to as Square,
      (analysis.promotion as PieceSymbol | null) ?? undefined,
      'manual'
    );
  }, [editMode, analysis, shouldAnalyze, isGameOver, commitMove]);

  const lastMove = history.length > 0 ? history[history.length - 1] : null;
  const activeBestFrom = !editMode && shouldAnalyze && !isGameOver ? analysis?.from ?? null : null;
  const activeBestTo = !editMode && shouldAnalyze && !isGameOver ? analysis?.to ?? null : null;

  const bestMoveFormatted =
    activeBestFrom && activeBestTo
      ? `${activeBestFrom.toUpperCase()} ➔ ${activeBestTo.toUpperCase()}`
      : null;

  const bestMoveSan = useMemo(
    () => (activeBestFrom && activeBestTo ? uciToSan(fen, analysis?.bestMove ?? null) : null),
    [fen, analysis?.bestMove, activeBestFrom, activeBestTo]
  );

  const eloBadgeText = elo >= ELO_MAX ? 'Max 3500' : `${elo} Elo`;

  const evalFormatted = formatEvalScore(evalSnapshot.cp, evalSnapshot.mate);
  const depthText = analysis?.depth ? `D${analysis.depth}` : isAnalyzing ? '...' : '—';

  // Pair moves for desktop compact move list
  const movePairs = useMemo(() => {
    const pairs: { num: number; white: string; black?: string }[] = [];
    for (let i = 0; i < history.length; i += 2) {
      pairs.push({
        num: Math.floor(i / 2) + 1,
        white: history[i].san,
        black: history[i + 1]?.san,
      });
    }
    return pairs;
  }, [history]);

  return (
    <div className="h-[100dvh] w-full overflow-hidden bg-[#0B0F19] text-slate-100 flex flex-col">
      {/* Compact Top Bar: Wordmark — 3 Speed Modes — Install App */}
      <header className="split-compact-header shrink-0 h-12 px-2.5 sm:px-5 border-b border-slate-800/80 bg-[#0E1422] flex items-center justify-between gap-2 sm:gap-4">
        {/* Brand */}
        <div className="flex items-center gap-2 min-w-0 shrink-0">
          <svg
            viewBox="0 0 32 32"
            className="w-6 h-6 shrink-0"
            aria-hidden="true"
          >
            <rect width="32" height="32" rx="8" fill="#10B981" fillOpacity="0.16" stroke="#10B981" strokeOpacity="0.45" />
            <path
              d="M17.2 7.5c4.7.5 7.4 3.8 7.1 13.5H10.5c0-4.4 4.5-3.2 3.6-10-.5-.1-1.3.8-2.1 1.3-.9.5-1.4.2-1.8-.6-.4-.9 1.7-3.4 3.3-4.2.5-.3.8-.9 1-1.6.7.2 1.4.9 1.6 1.6h1.1z"
              fill="#34D399"
            />
            <rect x="9.5" y="22.5" width="15" height="2.4" rx="1.2" fill="#10B981" />
          </svg>
          <span className="hidden sm:inline font-semibold tracking-tight text-sm sm:text-base text-slate-100 whitespace-nowrap">
            SF16 <span className="text-emerald-400">Bullet</span>
          </span>
        </div>

        {/* 3 Instant Speed Modes */}
        <div
          className="flex items-center bg-[#0B0F19] border border-slate-800 rounded-lg p-0.5 gap-0.5 shrink-0"
          role="group"
          aria-label="Engine analysis speed mode"
        >
          {(['bullet', 'blitz', 'deep'] as SpeedMode[]).map((mode) => {
            const active = speedMode === mode;
            const cfg = SPEED_MODES[mode];
            const Icon = mode === 'bullet' ? Zap : mode === 'blitz' ? Timer : Brain;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => setSpeedMode(mode)}
                aria-pressed={active}
                className={`flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-md text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                  active
                    ? 'bg-emerald-500 text-[#0B0F19] font-semibold'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Icon className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden="true" />
                <span>{cfg.label}</span>
                <span
                  className={`hidden sm:inline font-mono tabular-nums text-[10px] ${
                    active ? 'text-[#0B0F19]/80' : 'text-slate-500'
                  }`}
                >
                  {cfg.shortLabel}
                </span>
              </button>
            );
          })}
        </div>

        {/* Right Controls: Install App + Mute */}
        <div className="flex items-center gap-1.5 shrink-0">
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            className="min-w-[34px] min-h-[34px] rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors shrink-0"
            aria-label={muted ? 'Unmute move sounds' : 'Mute move sounds'}
            title={muted ? 'Unmute sounds' : 'Mute sounds'}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Engine Power (Elo) Control Bar right below the top mode bar */}
      <EloPowerBar
        elo={elo}
        confirmedElo={confirmedElo}
        confirmedDepth={confirmedDepth}
        isAnalyzing={isAnalyzing}
        disabled={editMode}
        onChangeElo={handleChangeElo}
      />

      {/* Main Content Area: Zero-Scroll Mobile Stack / Desktop 2-Column Cockpit */}
      <main className="flex-1 min-h-0 w-full max-w-6xl mx-auto flex flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_356px] lg:gap-6 px-2.5 sm:px-5 lg:py-3.5 overflow-hidden">
        {/* LEFT / PRIMARY COLUMN: Mobile HUD + Chessboard Stage + Mobile Bottom Bar */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Mobile & Split-Screen Compact Best Move + Side Selection HUD (hidden on desktop where right panel shows it) */}
          <div className="split-compact-hud lg:hidden shrink-0 py-1.5 flex items-center justify-between gap-2 border-b border-slate-800/60">
            {editMode ? (
              <div className="flex flex-col items-start min-w-0">
                <span className="text-sm font-semibold text-amber-300 leading-none">
                  Live Board Editor · Engine Paused
                </span>
                <span className="mt-1 text-[11px] text-slate-400 leading-none truncate">
                  Drag pieces freely, tap to remove, or select a spare piece below
                </span>
              </div>
            ) : (
              <>
                {/* Best Move Readout (tappable to play move immediately) */}
                <button
                  type="button"
                  onClick={handleApplyBestMove}
                  disabled={!bestMoveFormatted}
                  className="flex flex-col items-start text-left min-w-0 disabled:cursor-default group"
                  title={bestMoveFormatted ? 'Tap to play best move' : undefined}
                >
                  <div className="flex items-baseline gap-2">
                    {gameStatus ? (
                      <span className="text-sm font-semibold text-amber-400 truncate">
                        {gameStatus}
                      </span>
                    ) : bestMoveFormatted ? (
                      <>
                        <span className="font-mono tabular-nums text-lg sm:text-xl font-bold tracking-tight text-emerald-400 group-active:text-emerald-300 leading-none">
                          {bestMoveFormatted}
                        </span>
                        {bestMoveSan && (
                          <span className="font-mono text-xs font-semibold text-slate-300 leading-none">
                            {bestMoveSan}
                          </span>
                        )}
                      </>
                    ) : shouldAnalyze ? (
                      <span className="font-mono text-sm sm:text-base font-semibold text-emerald-300/80 leading-none">
                        {engineReady ? 'Calculating…' : 'Loading Engine…'}
                      </span>
                    ) : (
                      <span className="text-xs sm:text-sm font-medium text-slate-300 leading-none">
                        Opponent&apos;s move
                      </span>
                    )}
                  </div>

                  {/* Quiet unboxed metadata strip (no pills) */}
                  <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400 font-mono tabular-nums leading-none min-w-0">
                    {undoNotice ? (
                      <span className="font-sans text-amber-300 truncate">{undoNotice}</span>
                    ) : (
                      <>
                        <span>Eval {evalFormatted}</span>
                        <span aria-hidden="true">·</span>
                        <span>Depth {depthText}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-sans text-slate-500 truncate">
                          {autoPlayPaused
                            ? 'Auto-Play paused'
                            : shouldAnalyze
                            ? isMyTurn
                              ? 'Tap move or play'
                              : `${turn === 'w' ? 'White' : 'Black'} to play`
                            : 'Input opponent move'}
                        </span>
                      </>
                    )}
                  </div>
                </button>

                {/* Side Selector (Play as White / Play as Black) */}
                <div
                  className="flex items-center bg-[#111827] border border-slate-800 rounded-lg p-0.5 shrink-0"
                  role="group"
                  aria-label="Choose your side"
                >
                  <button
                    type="button"
                    onClick={() => handleSelectSide('w')}
                    aria-pressed={playerSide === 'w'}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      playerSide === 'w'
                        ? 'bg-slate-100 text-[#0B0F19]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-xs bg-white border border-slate-400 shrink-0"
                      aria-hidden="true"
                    />
                    <span>White</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectSide('b')}
                    aria-pressed={playerSide === 'b'}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      playerSide === 'b'
                        ? 'bg-emerald-500 text-[#0B0F19]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-xs bg-[#0B0F19] border border-slate-400 shrink-0"
                      aria-hidden="true"
                    />
                    <span>Black</span>
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Center Dynamic Chessboard Stage (Auto-fits remaining height & width) */}
          <div
            ref={stageRef}
            className="flex-1 min-h-0 w-full flex items-center justify-center py-1.5"
          >
            <div className="flex items-center justify-center gap-2 sm:gap-2.5">
              <EvalBar
                scoreCp={evalSnapshot.cp}
                scoreMate={evalSnapshot.mate}
                orientation={orientation}
                height={boardSize}
              />
              <ChessBoard
                chess={chessRef.current}
                fen={fen}
                orientation={orientation}
                boardSize={boardSize}
                bestMoveFrom={activeBestFrom}
                bestMoveTo={activeBestTo}
                lastMoveFrom={lastMove?.from ?? null}
                lastMoveTo={lastMove?.to ?? null}
                autoPromoteQueen={autoPromoteQueen}
                onMove={handleBoardMove}
                editMode={editMode}
                editBoard={editBoard}
                editTool={editTool}
                onEditMovePiece={handleEditMovePiece}
                onEditTapSquare={handleEditTapSquare}
                onEditRemovePiece={handleEditRemovePiece}
              />
            </div>
          </div>

          {/* Mobile & Split-Screen Bottom Area: Live Board Editor Panel OR Compact Thumb Action Bar */}
          {editMode ? (
            <div className="lg:hidden">
              <BoardEditorPanel
                editTool={editTool}
                editTurn={editTurn}
                error={editError}
                compact
                onSelectTool={setEditTool}
                onChangeTurn={setEditTurn}
                onClearBoard={handleEditClearBoard}
                onCancel={handleCancelEdit}
                onDone={handleDoneEdit}
              />
            </div>
          ) : (
            <div className="split-compact-footer lg:hidden shrink-0 h-13 pb-safe border-t border-slate-800/80 flex items-center justify-between gap-1 pt-1">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={history.length === 0}
                  className="flex items-center justify-center gap-1 px-2 sm:px-2.5 min-w-[36px] min-h-[40px] rounded-lg bg-[#111827] hover:bg-[#1A2234] active:scale-[0.97] border border-slate-800 text-xs font-medium text-slate-200 disabled:opacity-40 transition-all whitespace-nowrap shrink-0"
                  aria-label="Smart Undo move"
                  title={
                    autoPlay
                      ? 'Smart Undo (reverses engine auto-reply + mistaken move)'
                      : 'Undo move'
                  }
                >
                  <Undo2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">Undo</span>
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  className="flex items-center justify-center gap-1 px-2 sm:px-2.5 min-w-[36px] min-h-[40px] rounded-lg bg-[#111827] hover:bg-[#1A2234] active:scale-[0.97] border border-slate-800 text-xs font-medium text-slate-200 transition-all whitespace-nowrap shrink-0"
                  aria-label="Reset game"
                  title="Reset game"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">Reset</span>
                </button>
                <button
                  type="button"
                  onClick={handleFlip}
                  className="flex items-center justify-center gap-1 px-2 sm:px-2.5 min-w-[36px] min-h-[40px] rounded-lg bg-[#111827] hover:bg-[#1A2234] active:scale-[0.97] border border-slate-800 text-xs font-medium text-slate-200 transition-all whitespace-nowrap shrink-0"
                  aria-label="Flip board"
                  title="Flip board"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">Flip</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleEditMode}
                  aria-pressed={editMode}
                  className="flex items-center justify-center gap-1 px-2 sm:px-2.5 min-h-[40px] rounded-lg bg-[#111827] hover:bg-[#1A2234] active:scale-[0.97] border border-amber-500/40 text-[11px] sm:text-xs font-semibold text-amber-300 transition-all whitespace-nowrap shrink-0"
                  aria-label="Edit board position"
                  title="Live Board Editor"
                >
                  <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Edit</span>
                </button>
              </div>

              <div className="flex items-center gap-1">
                {/* Quick Auto-Promote Queen Toggle */}
                <button
                  type="button"
                  onClick={() => setAutoPromoteQueen((v) => !v)}
                  aria-pressed={autoPromoteQueen}
                  title="Auto-promote pawns to Queen"
                  className={`flex items-center gap-1 px-1.5 sm:px-2 min-h-[40px] rounded-lg border text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    autoPromoteQueen
                      ? 'bg-[#151C2C] border-emerald-500/45 text-emerald-400'
                      : 'bg-[#111827] border-slate-800 text-slate-400'
                  }`}
                >
                  <Crown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden min-[400px]:inline">Auto-Q</span>
                  <span className="min-[400px]:hidden">Q</span>
                </button>

                {/* Auto-Play My Move Toggle Switch */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoPlay}
                  onClick={() => {
                    clearAutoPlayPause();
                    setAutoPlay((v) => !v);
                  }}
                  className={`flex items-center gap-1.5 px-2 min-h-[40px] rounded-lg border text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    autoPlay
                      ? autoPlayPaused
                        ? 'bg-amber-500/15 border-amber-400/60 text-amber-300'
                        : 'bg-emerald-500/15 border-emerald-500/60 text-emerald-300'
                      : 'bg-[#111827] border-slate-800 text-slate-300'
                  }`}
                >
                  <span className="hidden min-[380px]:inline">Auto-Play</span>
                  <span className="min-[380px]:hidden">Auto</span>
                  <span
                    className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                      autoPlay
                        ? autoPlayPaused
                          ? 'bg-amber-400'
                          : 'bg-emerald-500'
                        : 'bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 rounded-full bg-white transition-transform ${
                        autoPlay ? 'translate-x-3.5' : 'translate-x-0.5'
                      }`}
                    />
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN (Desktop >= 1024px): Clean Single-Elevation Tactical Cockpit */}
        <aside className="hidden lg:flex flex-col min-h-0 bg-[#111827] border border-slate-800/90 rounded-2xl overflow-hidden">
          {/* Best Move Hero Readout */}
          <div className="p-5 border-b border-slate-800/80">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>
                {editMode
                  ? 'Live Board Editor'
                  : shouldAnalyze
                  ? isMyTurn
                    ? 'Best move recommendation'
                    : `Best move (${turn === 'w' ? 'White' : 'Black'} to play)`
                  : 'Waiting for opponent'}
              </span>
              <span className="font-mono tabular-nums text-slate-400">{engineLabel}</span>
            </div>

            <div className="mt-2.5 flex items-baseline justify-between gap-3">
              {editMode ? (
                <div className="text-lg font-semibold text-amber-300">Engine Paused</div>
              ) : gameStatus ? (
                <div className="text-lg font-semibold text-amber-400">{gameStatus}</div>
              ) : bestMoveFormatted ? (
                <button
                  type="button"
                  onClick={handleApplyBestMove}
                  className="text-left group focus-visible:outline-2 focus-visible:outline-emerald-400 rounded-md"
                  title="Click to play best move on board"
                >
                  <span className="font-mono tabular-nums text-3xl font-bold tracking-tight text-emerald-400 group-hover:text-emerald-300 transition-colors">
                    {bestMoveFormatted}
                  </span>
                  {bestMoveSan && (
                    <span className="ml-2.5 font-mono text-base font-semibold text-slate-300">
                      {bestMoveSan}
                    </span>
                  )}
                </button>
              ) : shouldAnalyze ? (
                <span className="font-mono text-xl font-semibold text-emerald-300/80">
                  {engineReady ? 'Calculating…' : 'Initializing…'}
                </span>
              ) : (
                <span className="text-lg font-medium text-slate-300">
                  Enter opponent&apos;s move
                </span>
              )}
            </div>

            <div className="mt-3 flex items-center gap-2 text-xs font-mono tabular-nums text-slate-400">
              <span>Eval {evalFormatted}</span>
              <span aria-hidden="true">·</span>
              <span>Depth {depthText}</span>
              <span aria-hidden="true">·</span>
              <span>{SPEED_MODES[speedMode].movetime}ms</span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-400/90">{eloBadgeText}</span>
            </div>

            {undoNotice && !editMode && (
              <div className="mt-2.5 text-xs font-medium text-amber-300">{undoNotice}</div>
            )}
          </div>

          {editMode ? (
            <div className="flex-1 min-h-0 flex flex-col justify-between overflow-y-auto">
              <div>
                <div className="px-5 pt-4 pb-1 text-xs text-slate-400 leading-relaxed">
                  Drag any piece freely to fix board desync, tap a piece to remove it, or tap a
                  spare piece below to place it on the board.
                </div>
                <BoardEditorPanel
                  editTool={editTool}
                  editTurn={editTurn}
                  error={editError}
                  onSelectTool={setEditTool}
                  onChangeTurn={setEditTurn}
                  onClearBoard={handleEditClearBoard}
                  onCancel={handleCancelEdit}
                  onDone={handleDoneEdit}
                />
              </div>
              <div className="px-5 py-3 border-t border-slate-800/80 text-[11px] text-slate-500">
                Stockfish calculations resume automatically when you tap Done.
              </div>
            </div>
          ) : (
            <>
              {/* Side Selection: Play as White / Play as Black */}
              <div className="p-5 border-b border-slate-800/80">
                <div className="text-xs font-medium text-slate-400 mb-2.5">Play as</div>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleSelectSide('w')}
                    aria-pressed={playerSide === 'w'}
                    className={`flex items-center justify-center gap-2 py-2.5 px-3 min-h-[44px] rounded-xl text-sm font-semibold border transition-all whitespace-nowrap ${
                      playerSide === 'w'
                        ? 'bg-slate-100 text-[#0B0F19] border-slate-100'
                        : 'bg-[#0B0F19] text-slate-300 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-xs bg-white border border-slate-400 shrink-0"
                      aria-hidden="true"
                    />
                    <span>Play as White</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectSide('b')}
                    aria-pressed={playerSide === 'b'}
                    className={`flex items-center justify-center gap-2 py-2.5 px-3 min-h-[44px] rounded-xl text-sm font-semibold border transition-all whitespace-nowrap ${
                      playerSide === 'b'
                        ? 'bg-emerald-500 text-[#0B0F19] border-emerald-500'
                        : 'bg-[#0B0F19] text-slate-300 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-xs bg-[#0B0F19] border border-slate-400 shrink-0"
                      aria-hidden="true"
                    />
                    <span>Play as Black</span>
                  </button>
                </div>
              </div>

              {/* Quick Actions & Automation Toggles */}
              <div className="p-5 border-b border-slate-800/80 space-y-3.5">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={history.length === 0}
                    title={
                      autoPlay
                        ? 'Smart Undo: reverses engine auto-reply and mistaken opponent move'
                        : 'Undo last move'
                    }
                    className="flex items-center justify-center gap-1.5 py-2.5 px-2 min-h-[42px] rounded-xl bg-[#0B0F19] hover:bg-slate-800/80 border border-slate-800 text-xs font-semibold text-slate-200 disabled:opacity-40 transition-colors whitespace-nowrap"
                  >
                    <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{autoPlay ? 'Smart Undo' : 'Undo'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleEditMode}
                    aria-pressed={editMode}
                    className="flex items-center justify-center gap-1.5 py-2.5 px-2 min-h-[42px] rounded-xl bg-[#0B0F19] hover:bg-amber-500/15 border border-amber-500/40 text-xs font-semibold text-amber-300 transition-colors whitespace-nowrap"
                  >
                    <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Edit Board</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleReset}
                    className="flex items-center justify-center gap-1.5 py-2.5 px-2 min-h-[42px] rounded-xl bg-[#0B0F19] hover:bg-slate-800/80 border border-slate-800 text-xs font-semibold text-slate-200 transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Reset</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleFlip}
                    className="flex items-center justify-center gap-1.5 py-2.5 px-2 min-h-[42px] rounded-xl bg-[#0B0F19] hover:bg-slate-800/80 border border-slate-800 text-xs font-semibold text-slate-200 transition-colors whitespace-nowrap"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Flip Board</span>
                  </button>
                </div>

                {/* Auto-Play My Move Switch */}
                <div className="flex items-center justify-between py-1">
                  <div className="min-w-0 pr-3">
                    <div className="text-sm font-medium text-slate-100">Auto-Play My Move</div>
                    <div className="text-xs text-slate-400">
                      {autoPlayPaused
                        ? 'Paused 1.5s after Smart Undo'
                        : 'Execute best move after 200ms'}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoPlay}
                    aria-label="Auto-Play My Move"
                    onClick={() => {
                      clearAutoPlayPause();
                      setAutoPlay((v) => !v);
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                      autoPlay
                        ? autoPlayPaused
                          ? 'bg-amber-400'
                          : 'bg-emerald-500'
                        : 'bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-4.5 w-4.5 rounded-full bg-white transition-transform ${
                        autoPlay ? 'translate-x-5.5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                {/* Auto-Promote Queen Switch */}
                <div className="flex items-center justify-between py-1">
                  <div className="min-w-0 pr-3">
                    <div className="text-sm font-medium text-slate-100">Auto-Promote to Queen</div>
                    <div className="text-xs text-slate-400">Instant promotion without prompt</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoPromoteQueen}
                    aria-label="Auto-Promote to Queen"
                    onClick={() => setAutoPromoteQueen((v) => !v)}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                      autoPromoteQueen ? 'bg-emerald-500' : 'bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-4.5 w-4.5 rounded-full bg-white transition-transform ${
                        autoPromoteQueen ? 'translate-x-5.5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Compact Internal Move History List */}
              <div className="flex-1 min-h-0 flex flex-col p-5 overflow-hidden">
                <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                  <span className="font-medium">Move History</span>
                  <span className="font-mono tabular-nums">{history.length} plies</span>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto move-list-scroll pr-1">
                  {movePairs.length === 0 ? (
                    <p className="text-xs text-slate-500 py-2">
                      Tap or drag any piece on the board to begin.
                    </p>
                  ) : (
                    <div className="space-y-1 font-mono tabular-nums text-xs">
                      {movePairs.map((pair) => (
                        <div
                          key={pair.num}
                          className="grid grid-cols-[2.25rem_1fr_1fr] items-center py-1 px-2 rounded-md odd:bg-[#0B0F19]/50"
                        >
                          <span className="text-slate-500">{pair.num}.</span>
                          <span className="text-slate-100 font-medium">{pair.white}</span>
                          <span className="text-slate-300">{pair.black ?? ''}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </aside>
      </main>

      <OfflineIndicator />
    </div>
  );
}
