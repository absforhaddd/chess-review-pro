// Chess Review Pro - PGN Normalizer, Opening EPD Lookup & Game Analysis Orchestrator
(function (global) {
  'use strict';

  function epdKey(fen) {
    const parts = String(fen || '').trim().split(/\s+/);
    return parts[0] + ' ' + parts[1] + ' ' + parts[2];
  }

  function flipScore(score) {
    if (!score) return { type: 'cp', value: 0 };
    return { type: score.type, value: -score.value };
  }

  function toWhitePov(scoreMoverPov, turnColor) {
    if (!scoreMoverPov) return { type: 'cp', value: 0 };
    return turnColor === 'w' ? { type: scoreMoverPov.type, value: scoreMoverPov.value } : flipScore(scoreMoverPov);
  }

  function formatEvalText(scoreWhitePov) {
    if (!scoreWhitePov) return '0.0';
    if (scoreWhitePov.type === 'mate') {
      const sign = scoreWhitePov.value >= 0 ? '+' : '-';
      return sign + 'M' + Math.abs(scoreWhitePov.value);
    }
    const pawns = (scoreWhitePov.value || 0) / 100;
    if (Math.abs(pawns) < 0.05) return '0.0';
    return (pawns > 0 ? '+' : '') + pawns.toFixed(1);
  }

  function uciFromMove(m) {
    return m.from + m.to + (m.promotion ? m.promotion.toLowerCase() : '');
  }

  function parseHeadersFromPgn(rawPgn) {
    const headers = {};
    const regex = /^\s*\[([A-Za-z0-9_]+)\s+"([^"]*)"\]\s*$/gm;
    let match;
    while ((match = regex.exec(rawPgn)) !== null) {
      headers[match[1]] = match[2];
    }
    return headers;
  }

  /**
   * Robust PGN normalizer:
   * - Accepts Chess.com mobile copy-pastes that have NO blank line between headers and "1. e4 e5"
   * - Strips clock/eval comments {...}, semicolon comments, NAGs ($1), and RAV variations (...)
   * - Handles SetUp "1" / custom FEN headers cleanly
   */
  function normalizePgn(rawPgn) {
    const text = String(rawPgn || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!text) return { headers: {}, cleanPgn: '', movesText: '' };

    const headers = parseHeadersFromPgn(text);
    const lines = text.split('\n');
    const headerLines = [];
    const bodyLines = [];
    let inMoves = false;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!inMoves && /^\[[A-Za-z0-9_]+\s+"[^"]*"\]$/.test(trimmed)) {
        headerLines.push(trimmed);
      } else if (!inMoves && trimmed === '') {
        continue;
      } else {
        inMoves = true;
        bodyLines.push(trimmed);
      }
    }

    let movesText = bodyLines.join(' ');
    // Strip brace comments { ... }
    movesText = movesText.replace(/\{[^}]*\}/g, ' ');
    // Strip nested variations ( ... )
    let prev = '';
    while (prev !== movesText) {
      prev = movesText;
      movesText = movesText.replace(/\([^()]*\)/g, ' ');
    }
    // Strip NAGs ($1, $2, etc.) and trailing annotations (!, ?, !?, ?!)
    movesText = movesText.replace(/\$\d+/g, ' ');
    movesText = movesText.replace(/([a-h1-8NBRQKO+#=-])[!?]+/g, '$1');
    movesText = movesText.replace(/\s+/g, ' ').trim();

    const cleanPgn = headerLines.length > 0
      ? headerLines.join('\n') + '\n\n' + movesText
      : movesText;

    return { headers, cleanPgn, movesText };
  }

  /**
   * Parse PGN into structured game object with starting FEN and verbose moves array.
   */
  function parsePgnGame(ChessCtor, rawPgn) {
    const { headers, cleanPgn, movesText } = normalizePgn(rawPgn);
    if (!movesText && !headers.FEN) {
      throw new Error('Please paste a valid PGN with moves.');
    }

    const isCustomSetup = headers.SetUp === '1' && Boolean(headers.FEN);
    const startFen = isCustomSetup
      ? headers.FEN
      : 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

    const chess = new ChessCtor();
    let loaded = false;

    // Try standard load_pgn / loadPgn first
    try {
      if (typeof chess.load_pgn === 'function') {
        loaded = chess.load_pgn(cleanPgn, { sloppy: true });
      } else if (typeof chess.loadPgn === 'function') {
        chess.loadPgn(cleanPgn);
        loaded = true;
      }
    } catch (_) {
      loaded = false;
    }

    // Fallback: token-by-token SAN playback (handles quirky PGNs gracefully)
    if (!loaded || chess.history().length === 0) {
      chess.load(startFen);
      const tokens = movesText
        .replace(/\b(1-0|0-1|1\/2-1\/2|\*)\b/g, ' ')
        .replace(/\d+\.(\.\.)?/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean);

      for (const tok of tokens) {
        const res = chess.move(tok, { sloppy: true });
        if (!res) {
          throw new Error('Could not read move "' + tok + '" in PGN.');
        }
      }
    }

    const verboseMoves = chess.history({ verbose: true });
    if (verboseMoves.length === 0) {
      throw new Error('No legal moves found in the pasted PGN.');
    }

    // Reconstruct every ply's exact FEN, legal move count, check state, and recapture flag
    const replay = new ChessCtor(startFen);
    const plies = [];
    let lastCaptureSq = null;

    for (let i = 0; i < verboseMoves.length; i++) {
      const mv = verboseMoves[i];
      const fenBefore = replay.fen();
      const turnColor = fenBefore.split(' ')[1] || 'w';
      const legalMoves = replay.moves({ verbose: true });
      const inCheckBefore = typeof replay.in_check === 'function' ? replay.in_check() : replay.inCheck();

      const applied = replay.move({ from: mv.from, to: mv.to, promotion: mv.promotion });
      if (!applied) {
        throw new Error('Replay failed at ply ' + (i + 1) + ': ' + mv.san);
      }

      const fenAfter = replay.fen();
      const isCheckmate = typeof replay.in_checkmate === 'function' ? replay.in_checkmate() : replay.isCheckmate();
      const isDraw = typeof replay.in_draw === 'function' ? replay.in_draw() : replay.isDraw();
      const isCheck = typeof replay.in_check === 'function' ? replay.in_check() : replay.inCheck();
      const isRecapture = Boolean(applied.captured) && lastCaptureSq === applied.to;

      lastCaptureSq = applied.captured ? applied.to : null;

      plies.push({
        ply: i + 1,
        moveNumber: Math.floor(i / 2) + 1,
        color: turnColor,
        san: applied.san,
        uci: uciFromMove(applied),
        from: applied.from,
        to: applied.to,
        piece: applied.piece,
        captured: applied.captured || null,
        promotion: applied.promotion || null,
        flags: applied.flags || '',
        fenBefore,
        fenAfter,
        legalMoveCount: legalMoves.length,
        inCheckBefore,
        isCheck,
        isCheckmate,
        isGameOver: isCheckmate || isDraw,
        isRecapture,
      });
    }

    // Infer result if header is missing
    let result = headers.Result || '*';
    if (result === '*') {
      const last = plies[plies.length - 1];
      if (last.isCheckmate) {
        result = last.color === 'w' ? '1-0' : '0-1';
      }
    }

    const whiteElo = headers.WhiteElo && /^\d+$/.test(headers.WhiteElo) ? parseInt(headers.WhiteElo, 10) : null;
    const blackElo = headers.BlackElo && /^\d+$/.test(headers.BlackElo) ? parseInt(headers.BlackElo, 10) : null;

    return {
      pgn: rawPgn.trim(),
      headers,
      white: headers.White || 'White',
      black: headers.Black || 'Black',
      whiteElo,
      blackElo,
      result,
      timeControl: headers.TimeControl || '',
      date: headers.Date || '',
      isCustomSetup,
      startFen,
      plies,
    };
  }

  /**
   * Run full Stockfish 19 Lite analysis on a parsed game.
   * Accepts any engine adapter with `newGame()` and `evaluatePosition(fen, opts)`.
   */
  async function analyzeGame(options) {
    const {
      ChessCtor,
      engine,
      openingsMap,
      rawPgn,
      modeId,
      onProgress,
      signal,
    } = options;

    const Classifier = global.CRP_CLASSIFIER || require('./classifier.js');
    const Rating = global.CRP_RATING || require('./rating.js');
    const EngineMod = global.CRP_ENGINE || require('./engine.js');

    const mode = EngineMod.SEARCH_MODES[modeId] || EngineMod.SEARCH_MODES.balanced;
    const game = parsePgnGame(ChessCtor, rawPgn);
    const plies = game.plies;
    const N = plies.length;

    // 1. Pre-scan contiguous opening book plies (move <= 12, standard start only)
    const bookHits = new Array(N).fill(null);
    let lastBookIndex = -1;
    let detectedOpening = { eco: '', name: 'Custom / Unknown Opening' };

    if (!game.isCustomSetup && openingsMap) {
      for (let i = 0; i < N; i++) {
        if (plies[i].moveNumber > 12) break;
        const hit = openingsMap[epdKey(plies[i].fenAfter)];
        if (hit) {
          bookHits[i] = { eco: hit[0], name: hit[1] };
          lastBookIndex = i;
          detectedOpening = { eco: hit[0], name: hit[1] };
        } else {
          break;
        }
      }
    }

    // 2. Collect all N+1 FEN positions (index 0 = startFen, index k = plies[k-1].fenAfter)
    const positions = new Array(N + 1);
    positions[0] = game.startFen;
    for (let i = 0; i < N; i++) {
      positions[i + 1] = plies[i].fenAfter;
    }

    await engine.newGame();
    if (engine.acquireWakeLock) await engine.acquireWakeLock();

    const posEvals = new Array(N + 1).fill(null);
    const startTime = Date.now();

    try {
      // Position 0: starting position (standard start uses known +20cp baseline unless custom setup)
      if (!game.isCustomSetup && lastBookIndex >= 0) {
        posEvals[0] = {
          fen: positions[0],
          turn: 'w',
          depth: 10,
          lines: [{ multipv: 1, depth: 10, score: { type: 'cp', value: 20 }, move: plies[0].uci, pv: [plies[0].uci] }],
        };
      } else {
        posEvals[0] = await engine.evaluatePosition(positions[0], {
          depth: mode.depth,
          multiPv: mode.multiPv,
          timeoutMs: mode.timeoutMs,
          signal,
        });
      }

      if (onProgress) {
        onProgress({ done: 1, total: N + 1, percent: Math.round((1 / (N + 1)) * 100), ply: 0 });
      }

      // Evaluate positions 1..N
      for (let idx = 1; idx <= N; idx++) {
        if (signal && signal.aborted) throw new Error('CANCELLED');

        const prevPly = plies[idx - 1];
        const nextPly = idx < N ? plies[idx] : null;

        // Terminal position (checkmate or draw): no engine call needed
        if (prevPly.isCheckmate) {
          posEvals[idx] = {
            fen: positions[idx],
            turn: positions[idx].split(' ')[1] || 'w',
            depth: mode.depth,
            lines: [{ multipv: 1, depth: mode.depth, score: { type: 'mate', value: 0 }, move: '', pv: [] }],
          };
        } else if (prevPly.isGameOver) {
          posEvals[idx] = {
            fen: positions[idx],
            turn: positions[idx].split(' ')[1] || 'w',
            depth: mode.depth,
            lines: [{ multipv: 1, depth: mode.depth, score: { type: 'cp', value: 0 }, move: '', pv: [] }],
          };
        }
        // Forced single legal move on nextPly: only need MultiPV 1
        else {
          const isBookPos = (idx - 1) <= lastBookIndex;
          const isTransitionPly = (idx - 1) === lastBookIndex;

          let targetDepth = mode.depth;
          let targetMpv = mode.multiPv;

          if (isBookPos && !isTransitionPly) {
            // Contiguous book position before the transition ply: cheap Depth 10, MultiPV 1
            targetDepth = 10;
            targetMpv = 1;
          } else if (isTransitionPly) {
            // Transition ply (last book position): keep MultiPV >= 2 so first move out of book can earn Great/Brilliant
            targetDepth = mode.depth;
            targetMpv = Math.max(2, mode.multiPv);
          } else if (nextPly && nextPly.legalMoveCount <= 1) {
            targetDepth = Math.min(12, mode.depth);
            targetMpv = 1;
          } else {
            // Smart conditional MultiPV: if previous position was already decided (|eval| >= 900cp or mate), use MultiPV 1
            const prevTop = posEvals[idx - 1] && posEvals[idx - 1].lines && posEvals[idx - 1].lines[0];
            const prevDecided = prevTop && (
              prevTop.score.type === 'mate' ||
              Math.abs(prevTop.score.value) >= 900
            );
            if (prevDecided) {
              targetMpv = 1;
              targetDepth = Math.min(12, mode.depth);
            }
          }

          posEvals[idx] = await engine.evaluatePosition(positions[idx], {
            depth: targetDepth,
            multiPv: targetMpv,
            timeoutMs: mode.timeoutMs,
            signal,
          });
        }

        if (onProgress) {
          onProgress({
            done: idx + 1,
            total: N + 1,
            percent: Math.round(((idx + 1) / (N + 1)) * 100),
            ply: idx,
          });
        }
      }
    } finally {
      if (engine.releaseWakeLock) await engine.releaseWakeLock();
    }

    // 3. Classify every ply using ONE consistent post-move eval source
    const analyzedMoves = [];
    const whiteCounts = Classifier.emptyCounts();
    const blackCounts = Classifier.emptyCounts();
    let prevOppClass = null;
    let prevOppEpGift = 0;

    for (let i = 0; i < N; i++) {
      const ply = plies[i];
      const preEval = posEvals[i];
      const postEval = posEvals[i + 1];

      const preLines = (preEval && preEval.lines) || [];
      const pv1 = preLines[0] || { score: { type: 'cp', value: 0 }, move: '' };
      const pv2 = preLines[1] || null;

      // Single consistent post-move eval source:
      // If played move is in pre-move MultiPV list (and preEval was searched at full depth), pull scoreAfter from that matched line;
      // otherwise pull from next ply's pv1 (flipped to mover's POV).
      const matchedPreLine = !ply.isCheckmate && preLines.find((l) => l.move === ply.uci);
      let scoreAfterMoverPov;
      if (ply.isCheckmate) {
        scoreAfterMoverPov = { type: 'mate', value: 1 };
      } else if (matchedPreLine && (i > lastBookIndex || matchedPreLine.depth >= 10)) {
        scoreAfterMoverPov = matchedPreLine.score;
      } else {
        const nextTop = postEval && postEval.lines && postEval.lines[0];
        scoreAfterMoverPov = nextTop ? flipScore(nextTop.score) : { type: 'cp', value: 0 };
      }

      const playerElo = ply.color === 'w' ? game.whiteElo : game.blackElo;

      // Best move SAN for coach display
      let bestMoveSan = '';
      if (pv1.move) {
        try {
          const tmp = new ChessCtor(ply.fenBefore);
          const bm = tmp.move({
            from: pv1.move.slice(0, 2),
            to: pv1.move.slice(2, 4),
            promotion: pv1.move[4] || undefined,
          });
          if (bm) bestMoveSan = bm.san;
        } catch (_) {
          bestMoveSan = pv1.move;
        }
      }

      const result = Classifier.classifyMove({
        ChessCtor,
        moveObj: ply,
        fenBefore: ply.fenBefore,
        fenAfter: ply.fenAfter,
        moveNumber: ply.moveNumber,
        legalMoveCount: ply.legalMoveCount,
        playerElo,
        isBookCandidate: Boolean(bookHits[i]),
        isCheckmate: ply.isCheckmate,
        inCheckBefore: ply.inCheckBefore,
        scoreBefore: pv1.score,
        scoreSecond: pv2 ? pv2.score : null,
        scoreAfter: scoreAfterMoverPov,
        bestMoveUci: pv1.move || '',
        playedUci: ply.uci,
        prevOppClass,
        prevOppEpGift,
        isRecapture: ply.isRecapture,
      });

      if (ply.color === 'w') whiteCounts[result.category]++;
      else blackCounts[result.category]++;

      const evalWhitePov = toWhitePov(scoreAfterMoverPov, ply.color);
      const evalText = ply.isCheckmate
        ? (ply.color === 'w' ? '1-0' : '0-1')
        : formatEvalText(evalWhitePov);

      // Build concise human-friendly coach message
      let coachText = result.reason;
      if (
        bestMoveSan &&
        bestMoveSan !== ply.san &&
        ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(result.category)
      ) {
        coachText += ' ' + bestMoveSan + ' was stronger here.';
      } else if (result.category === 'book' && bookHits[i]) {
        coachText = bookHits[i].eco + ': ' + bookHits[i].name + '.';
      }

      analyzedMoves.push({
        ply: ply.ply,
        moveNumber: ply.moveNumber,
        color: ply.color,
        san: ply.san,
        uci: ply.uci,
        from: ply.from,
        to: ply.to,
        piece: ply.piece,
        captured: ply.captured,
        promotion: ply.promotion,
        flags: ply.flags,
        fenBefore: ply.fenBefore,
        fenAfter: ply.fenAfter,
        isCheck: ply.isCheck,
        isCheckmate: ply.isCheckmate,
        isGameOver: ply.isGameOver,
        bestMoveUci: pv1.move || '',
        bestMoveSan,
        category: result.category,
        isBook: result.isBook,
        isSingleLegalMove: result.isSingleLegalMove,
        epBefore: Number(result.epBefore.toFixed(4)),
        epAfter: Number(result.epAfter.toFixed(4)),
        epLoss: Number(result.epLoss.toFixed(4)),
        accLoss: Number(result.accLoss.toFixed(4)),
        evalWhitePov,
        evalText,
        opening: bookHits[i] || null,
        coachText,
        phase: 'opening',
      });

      // Track opponent's error gift for next ply's Miss check
      prevOppClass = result.category;
      prevOppEpGift = result.epLoss;
    }

    // 4. Assign monotonic phases, compute accuracies & Elo-anchored Game Ratings
    Rating.assignGamePhases(analyzedMoves);

    const whiteMoves = analyzedMoves.filter((m) => m.color === 'w');
    const blackMoves = analyzedMoves.filter((m) => m.color === 'b');

    const whiteAcc = Classifier.computeSideAccuracy(whiteMoves);
    const blackAcc = Classifier.computeSideAccuracy(blackMoves);

    const whiteNonBook = whiteMoves.filter((m) => !m.isBook && !m.isSingleLegalMove).length;
    const blackNonBook = blackMoves.filter((m) => !m.isBook && !m.isSingleLegalMove).length;

    const whiteRating = Rating.computeGameRating({
      side: 'w',
      accuracy: whiteAcc,
      elo: game.whiteElo,
      result: game.result,
      totalPlies: N,
      nonBookCount: whiteNonBook,
    });

    const blackRating = Rating.computeGameRating({
      side: 'b',
      accuracy: blackAcc,
      elo: game.blackElo,
      result: game.result,
      totalPlies: N,
      nonBookCount: blackNonBook,
    });

    const elapsedSec = Math.round((Date.now() - startTime) / 100) / 10;

    return {
      version: '1.0.0',
      mode: mode.id,
      modeLabel: mode.label,
      depth: mode.depth,
      engineName: 'Stockfish 19 Lite WASM',
      elapsedSec,
      pgn: game.pgn,
      startFen: game.startFen,
      isCustomSetup: game.isCustomSetup,
      headers: game.headers,
      white: {
        name: game.white,
        elo: game.whiteElo,
        accuracy: whiteAcc,
        gameRating: whiteRating.rating,
        gameRatingLabel: whiteRating.label,
        counts: whiteCounts,
        phases: {
          opening: Classifier.computePhaseAccuracy(whiteMoves, 'opening'),
          middlegame: Classifier.computePhaseAccuracy(whiteMoves, 'middlegame'),
          endgame: Classifier.computePhaseAccuracy(whiteMoves, 'endgame'),
        },
      },
      black: {
        name: game.black,
        elo: game.blackElo,
        accuracy: blackAcc,
        gameRating: blackRating.rating,
        gameRatingLabel: blackRating.label,
        counts: blackCounts,
        phases: {
          opening: Classifier.computePhaseAccuracy(blackMoves, 'opening'),
          middlegame: Classifier.computePhaseAccuracy(blackMoves, 'middlegame'),
          endgame: Classifier.computePhaseAccuracy(blackMoves, 'endgame'),
        },
      },
      result: game.result,
      opening: detectedOpening,
      totalPlies: N,
      moves: analyzedMoves,
    };
  }

  const api = {
    epdKey,
    normalizePgn,
    parsePgnGame,
    analyzeGame,
    formatEvalText,
    toWhitePov,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  global.CRP_ANALYZER = api;
})(typeof window !== 'undefined' ? window : globalThis);
