// Chess Review Pro - Unified Accuracy & 10-Category Move Classifier (No "Tricky")
// Calibrated for Stockfish 19 Lite Single WASM against Chess.com V2 & Chessigma
(function (global) {
  'use strict';

  const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

  const CATEGORY_META = {
    brilliant:  { key: 'brilliant',  label: 'Brilliant',  symbol: '!!', color: '#26c2a3', bg: 'rgba(38,194,163,0.18)' },
    great:      { key: 'great',      label: 'Great',      symbol: '!',  color: '#5c8bb0', bg: 'rgba(92,139,176,0.18)' },
    best:       { key: 'best',       label: 'Best',       symbol: '★',  color: '#81b64c', bg: 'rgba(129,182,76,0.18)' },
    excellent:  { key: 'excellent',  label: 'Excellent',  symbol: '👍', color: '#96bc4b', bg: 'rgba(150,188,75,0.16)' },
    good:       { key: 'good',       label: 'Good',       symbol: '✓',  color: '#96af8b', bg: 'rgba(150,175,139,0.16)' },
    book:       { key: 'book',       label: 'Book',       symbol: '📖', color: '#c49a6c', bg: 'rgba(196,154,108,0.18)' },
    inaccuracy: { key: 'inaccuracy', label: 'Inaccuracy', symbol: '?!', color: '#f7c631', bg: 'rgba(247,198,49,0.18)' },
    mistake:    { key: 'mistake',    label: 'Mistake',    symbol: '?',  color: '#e58f2a', bg: 'rgba(229,143,42,0.18)' },
    miss:       { key: 'miss',       label: 'Miss',       symbol: '✕',  color: '#e66c63', bg: 'rgba(230,108,99,0.18)' },
    blunder:    { key: 'blunder',    label: 'Blunder',    symbol: '??', color: '#ca3431', bg: 'rgba(202,52,49,0.20)' },
  };

  const CATEGORY_ORDER = [
    'brilliant', 'great', 'best', 'excellent', 'good',
    'book', 'inaccuracy', 'mistake', 'miss', 'blunder',
  ];

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  /**
   * Convert an engine score { type: 'cp'|'mate', value: number } (from mover's POV)
   * into an effective centipawn value clamped to [-1000, 1000].
   */
  function scoreToEffectiveCp(score) {
    if (!score) return 0;
    if (score.type === 'mate') {
      if (score.value > 0) return 1000;
      if (score.value < 0) return -1000;
      return 0;
    }
    return clamp(Number(score.value) || 0, -1000, 1000);
  }

  /**
   * Accuracy win probability (fixed k = 0.0015, corentinjc Stockfish 19 Lite calibrated).
   */
  function winAcc(scoreMoverPov) {
    if (!scoreMoverPov) return 50;
    if (scoreMoverPov.type === 'mate') {
      if (scoreMoverPov.value > 0) return 100 / (1 + Math.exp(-0.0015 * 1500));
      if (scoreMoverPov.value < 0) return 100 / (1 + Math.exp(0.0015 * 1500));
      return 50;
    }
    const cp = clamp(Number(scoreMoverPov.value) || 0, -1500, 1500);
    return 100 / (1 + Math.exp(-0.0015 * cp));
  }

  /**
   * Rating-conditioned classification slope scale(elo).
   * Gentler for beginners (~0.85x at 450-500 Elo), steeper for masters (~1.55x at 2500+).
   * Defaults to 1200 when Elo is missing.
   */
  function classificationScale(elo) {
    const e = Number.isFinite(Number(elo)) && Number(elo) > 0 ? Number(elo) : 1200;
    return 0.00368208 * (0.85 + 0.70 / (1 + Math.exp(-0.010 * (e - 1500))));
  }

  /**
   * Rating-conditioned Expected Points EP in [0, 1] from mover's POV.
   */
  function expectedPoints(scoreMoverPov, elo) {
    if (!scoreMoverPov) return 0.5;
    if (scoreMoverPov.type === 'mate') {
      if (scoreMoverPov.value > 0) return 1.0;
      if (scoreMoverPov.value < 0) return 0.0;
    }
    const cp = clamp(Number(scoreMoverPov.value) || 0, -1000, 1000);
    const s = classificationScale(elo);
    return 1 / (1 + Math.exp(-s * cp));
  }

  /**
   * Compute overall accuracy for a list of moves belonging to one side.
   * Excludes Book moves and forced single-legal-move replies.
   */
  function computeSideAccuracy(sideMoves) {
    const scored = sideMoves.filter((m) => !m.isBook && !m.isSingleLegalMove);
    if (scored.length === 0) return 100.0;
    let totalLoss = 0;
    for (const m of scored) {
      totalLoss += m.accLoss;
    }
    const avgLoss = totalLoss / scored.length;
    const raw = clamp(100 - 15.2 * Math.pow(Math.max(0, avgLoss), 0.84), 0, 100);
    return Math.round(raw * 10) / 10;
  }

  function computePhaseAccuracy(sideMoves, phaseName) {
    const phaseMoves = sideMoves.filter((m) => m.phase === phaseName && !m.isBook && !m.isSingleLegalMove);
    if (phaseMoves.length === 0) return null;
    let totalLoss = 0;
    for (const m of phaseMoves) {
      totalLoss += m.accLoss;
    }
    const avgLoss = totalLoss / phaseMoves.length;
    const raw = clamp(100 - 15.2 * Math.pow(Math.max(0, avgLoss), 0.84), 0, 100);
    return Math.round(raw * 10) / 10;
  }

  /**
   * Legal Static Exchange Evaluation (SEE) on a target square using chess.js.
   * ZERO illegal FEN turn flipping! Always uses legal moves from the actual side to move.
   * Returns net material gain (in pawns) for the side currently to move if they initiate captures on targetSq.
   */
  function staticExchangeEval(ChessCtor, fen, targetSq) {
    if (!ChessCtor || !fen || !targetSq) return 0;
    try {
      const sim = new ChessCtor(fen);
      const targetPiece = sim.get(targetSq);
      if (!targetPiece) return 0;

      const gains = [];
      let currentTargetVal = PIECE_VALUE[targetPiece.type] || 0;
      let depth = 0;

      while (depth < 12) {
        const captures = sim.moves({ verbose: true }).filter((mv) => mv.to === targetSq && (mv.captured || mv.flags.includes('c')));
        if (captures.length === 0) break;

        // Least Valuable Attacker (LVA)
        captures.sort((a, b) => (PIECE_VALUE[a.piece] || 99) - (PIECE_VALUE[b.piece] || 99));
        const bestCap = captures[0];
        const attackerVal = bestCap.promotion ? (PIECE_VALUE[bestCap.promotion] || 9) : (PIECE_VALUE[bestCap.piece] || 0);

        gains.push(currentTargetVal);
        currentTargetVal = attackerVal;

        const applied = sim.move({ from: bestCap.from, to: bestCap.to, promotion: bestCap.promotion || 'q' });
        if (!applied) break;
        depth++;
      }

      if (gains.length === 0) return 0;
      // Minimax stand-pat backwards
      for (let i = gains.length - 1; i > 0; i--) {
        gains[i - 1] = Math.max(0, gains[i - 1] - gains[i]);
      }
      return Math.max(0, gains[0]);
    } catch (_) {
      return 0;
    }
  }

  /**
   * Check whether the moved piece (or another own piece) is legitimately sacrificed
   * or hung after the move using legal chess.js SEE (zero illegal FEN manipulation).
   * Returns { netLossOnDest, maxOwnHangingLoss, isTrappedBefore, opponentHadHigherThreat }.
   */
  function inspectTacticalMaterial(ChessCtor, fenBefore, fenAfter, moveObj) {
    const empty = { netLossOnDest: 0, maxOwnHangingLoss: 0, isTrappedBefore: false, opponentHadHigherThreat: false };
    if (!ChessCtor || !fenBefore || !fenAfter || !moveObj) return empty;
    try {
      const movedVal = PIECE_VALUE[moveObj.piece] || 0;
      const capVal = moveObj.captured ? (PIECE_VALUE[moveObj.captured] || 0) : 0;

      // 1. After the move, it is the opponent's turn in fenAfter.
      // Check how much material the opponent wins by capturing on moveObj.to
      const oppGainOnDest = staticExchangeEval(ChessCtor, fenAfter, moveObj.to);
      const netLossOnDest = Math.max(0, oppGainOnDest - capVal);

      // 2. Check max material opponent can win on ANY of our squares in fenAfter
      const afterSim = new ChessCtor(fenAfter);
      const oppCaptures = afterSim.moves({ verbose: true }).filter((mv) => mv.captured);
      const attackedSquares = new Set(oppCaptures.map((mv) => mv.to));
      let maxOwnHangingLoss = netLossOnDest;
      for (const sq of attackedSquares) {
        const gain = staticExchangeEval(ChessCtor, fenAfter, sq);
        const net = Math.max(0, gain - capVal);
        if (net > maxOwnHangingLoss) maxOwnHangingLoss = net;
      }

      // 3. Danger-levels & trapped-piece guard on fenBefore:
      // Check if the moved piece had any safe non-losing square in fenBefore
      let isTrappedBefore = false;
      let opponentHadHigherThreat = false;
      if (movedVal >= 3) {
        const beforeSim = new ChessCtor(fenBefore);
        const pieceMoves = beforeSim.moves({ square: moveObj.from, verbose: true });
        let safeSquareExists = false;
        for (const pm of pieceMoves) {
          const testSim = new ChessCtor(fenBefore);
          const r = testSim.move({ from: pm.from, to: pm.to, promotion: pm.promotion || 'q' });
          if (!r) continue;
          const lossThere = Math.max(0, staticExchangeEval(ChessCtor, testSim.fen(), pm.to) - (pm.captured ? (PIECE_VALUE[pm.captured] || 0) : 0));
          if (lossThere < 1) {
            safeSquareExists = true;
            break;
          }
        }
        isTrappedBefore = !safeSquareExists;

        // Check if opponent already had an equally high or higher hanging piece (simple trade/counter-attack)
        const ourCapturesBefore = beforeSim.moves({ verbose: true }).filter((mv) => mv.captured);
        for (const oc of ourCapturesBefore) {
          const v = PIECE_VALUE[oc.captured] || 0;
          if (v >= movedVal && oc.to !== moveObj.to) {
            opponentHadHigherThreat = true;
            break;
          }
        }
      }

      return { netLossOnDest, maxOwnHangingLoss, isTrappedBefore, opponentHadHigherThreat };
    } catch (_) {
      return empty;
    }
  }

  function bandOf(ep) {
    if (ep >= 0.70) return 'win';
    if (ep <= 0.30) return 'loss';
    return 'draw';
  }

  /**
   * Classify a single ply using all locked rules in strict priority order.
   *
   * ctx = {
   *   ChessCtor,
   *   moveObj,            // chess.js verbose move
   *   fenBefore,
   *   fenAfter,
   *   moveNumber,         // 1-based full move number
   *   legalMoveCount,
   *   playerElo,          // number or null
   *   isBookCandidate,    // contiguous EPD hit && moveNumber <= 12 && !isCustomSetup
   *   isCheckmate,        // mover delivered #
   *   inCheckBefore,      // mover was in check before moving
   *   scoreBefore,        // { type: 'cp'|'mate', value } mover POV (from pre-move pv1)
   *   scoreSecond,        // { type: 'cp'|'mate', value } mover POV (from pre-move pv2) or null
   *   scoreAfter,         // { type: 'cp'|'mate', value } mover POV (single consistent source!)
   *   bestMoveUci,        // pv1 UCI string
   *   playedUci,          // played move UCI string
   *   prevOppClass,       // previous opponent move classification key or null
   *   prevOppEpGift,      // EP gained by mover from opponent's previous move (>= 0)
   *   isRecapture,        // true if mover simply recaptured on the same square opponent just captured
   * }
   */
  function classifyMove(ctx) {
    const {
      ChessCtor,
      moveObj,
      fenBefore,
      fenAfter,
      legalMoveCount,
      playerElo,
      isBookCandidate,
      isCheckmate,
      inCheckBefore,
      scoreBefore,
      scoreSecond,
      scoreAfter,
      bestMoveUci,
      playedUci,
      prevOppClass,
      prevOppEpGift,
      isRecapture,
    } = ctx;

    const epBefore = expectedPoints(scoreBefore, playerElo);
    const epSecond = scoreSecond ? expectedPoints(scoreSecond, playerElo) : null;
    const epAfter = isCheckmate ? 1.0 : expectedPoints(scoreAfter, playerElo);
    const epLoss = Math.max(0, epBefore - epAfter);

    const wBefore = winAcc(scoreBefore);
    const wAfter = isCheckmate ? 100.0 : winAcc(scoreAfter);
    const accLoss = clamp(wBefore - wAfter, 0, 15);

    const isSingleLegalMove = legalMoveCount <= 1;
    const isStrictPv1 = Boolean(bestMoveUci && playedUci && bestMoveUci === playedUci);

    // Mate-distance tie & slower-mate checks (from mover's POV)
    const mB = scoreBefore && scoreBefore.type === 'mate' ? scoreBefore.value : null;
    const mA = scoreAfter && scoreAfter.type === 'mate' ? scoreAfter.value : null;

    let isExactMateTie = false;
    let isSlowerWinningMate = false;
    if (!isCheckmate && mB !== null && mA !== null) {
      if (mB > 0 && mA > 0) {
        // Winning side: played move must maintain or shorten mate (mA <= mB - 1 in plies/moves)
        if (mA <= Math.max(1, mB - 1)) {
          isExactMateTie = true;
        } else {
          isSlowerWinningMate = true;
        }
      } else if (mB < 0 && mA < 0) {
        // Losing side: alternate optimal defense with full resistance (|mA| >= |mB|)
        if (Math.abs(mA) >= Math.abs(mB)) {
          isExactMateTie = true;
        }
      }
    }

    // Equal-eval PV tie-breaker (|cp1 - cp2| <= 5 inside MultiPV)
    let isEqualCpTie = false;
    if (
      !isStrictPv1 &&
      scoreBefore && scoreBefore.type === 'cp' &&
      scoreAfter && scoreAfter.type === 'cp' &&
      Math.abs(scoreBefore.value - scoreAfter.value) <= 5
    ) {
      isEqualCpTie = true;
    }

    const isTopOrTie = isCheckmate || isSingleLegalMove || isStrictPv1 || isExactMateTie || isEqualCpTie;

    let category = 'good';
    let isBook = false;
    let reason = '';

    // 1. Checkmate delivered (#) -> Always Best
    if (isCheckmate) {
      category = 'best';
      reason = 'Checkmate! You finished the game cleanly.';
    }
    // 2. Book -> Contiguous EPD match, move <= 12, standard start, epLoss <= 0.08
    else if (isBookCandidate && epLoss <= 0.08) {
      category = 'book';
      isBook = true;
      reason = 'A standard opening book move.';
    }
    else {
      // Tactical inspection only when needed (Brilliant or Concrete Blunder Guard)
      const needsTactics =
        (epLoss <= 0.025 && moveObj && (PIECE_VALUE[moveObj.piece] || 0) >= 3 && !moveObj.promotion && !inCheckBefore) ||
        (epLoss > 0.20);
      const tactics = needsTactics
        ? inspectTacticalMaterial(ChessCtor, fenBefore, fenAfter, moveObj)
        : { netLossOnDest: 0, maxOwnHangingLoss: 0, isTrappedBefore: false, opponentHadHigherThreat: false };

      const parsedElo = Number.isFinite(Number(playerElo)) && Number(playerElo) > 0 ? Number(playerElo) : 1200;
      const brilliantEpTol = parsedElo < 1000 ? 0.02 : 0.015;

      // 3. Brilliant (!!)
      const isBrilliant =
        !isSingleLegalMove &&
        !inCheckBefore &&
        moveObj &&
        moveObj.piece !== 'p' &&
        moveObj.piece !== 'k' &&
        !moveObj.promotion &&
        epLoss <= brilliantEpTol &&
        epAfter >= 0.45 &&
        (epSecond === null || epSecond < 0.85) &&
        tactics.netLossOnDest >= 2 &&
        !tactics.isTrappedBefore &&
        !tactics.opponentHadHigherThreat;

      if (isBrilliant) {
        category = 'brilliant';
        reason = 'A brilliant piece sacrifice that keeps your position strong!';
      }
      // 4. Great (!)
      else if (
        isStrictPv1 &&
        !isSingleLegalMove &&
        !isRecapture &&
        !inCheckBefore &&
        epSecond !== null &&
        epSecond < 0.85 &&
        epBefore >= 0.15 &&
        epBefore <= 0.92 &&
        (
          ((epBefore - epSecond) >= 0.10 && bandOf(epBefore) !== bandOf(epSecond)) ||
          (epBefore - epSecond) >= 0.16
        )
      ) {
        category = 'great';
        reason = 'You found the only strong move in a critical position.';
      }
      // 5. Slower winning mate downgrades to Excellent
      else if (isSlowerWinningMate) {
        category = 'excellent';
        reason = 'Still a forced mate, though a faster checkmate was available.';
      }
      // 6. Best
      else if (isTopOrTie) {
        category = 'best';
        reason = isSingleLegalMove
          ? 'The only legal move available.'
          : 'This matches the engine\'s top choice.';
      }
      // 7. Concrete Blunder Guard (Before Miss)
      else {
        const allowsForcedMate = mA !== null && mA < 0 && (mB === null || mB >= 0);
        const collapsesPosition = epBefore >= 0.50 && epAfter < 0.20;
        const hangsMaterial = tactics.maxOwnHangingLoss >= 1;
        const concreteBlunder = epLoss > 0.20 && (hangsMaterial || allowsForcedMate || collapsesPosition);

        if (concreteBlunder) {
          category = 'blunder';
          reason = allowsForcedMate
            ? 'This allows a forced checkmate.'
            : hangsMaterial
              ? 'This leaves material hanging and drops the evaluation.'
              : 'This gives up a strong or equal position.';
        }
        // 8. Miss (X)
        else {
          const oppMadeError = prevOppClass === 'inaccuracy' || prevOppClass === 'mistake' || prevOppClass === 'blunder';
          const missedWinningEdge = epBefore >= 0.70 && epAfter < 0.70;
          const missedForcedMate = mB !== null && mB > 0 && (mA === null || mA <= 0);
          const gaveBackGift = (prevOppEpGift || 0) >= 0.10 && epLoss >= 0.55 * (prevOppEpGift || 0);

          if (oppMadeError && epLoss >= 0.05 && (missedWinningEdge || missedForcedMate || gaveBackGift)) {
            category = 'miss';
            reason = missedForcedMate
              ? 'You missed a forced checkmate after your opponent\'s mistake.'
              : 'Your opponent gave you a big chance, but this lets them off the hook.';
          }
          // 9-13. Standard EP loss buckets
          else if (epLoss <= 0.02) {
            category = 'excellent';
            reason = 'Nearly as strong as the engine\'s top move.';
          } else if (epLoss <= 0.05) {
            category = 'good';
            reason = 'A solid move, though a slightly sharper option existed.';
          } else if (epLoss <= 0.10) {
            category = 'inaccuracy';
            reason = 'A slight slip that gives your opponent a bit more room.';
          } else if (epLoss <= 0.20) {
            category = 'mistake';
            reason = 'A mistake that significantly weakens your position.';
          } else {
            category = 'blunder';
            reason = 'A serious blunder that heavily hurts your chances.';
          }
        }
      }
    }

    return {
      category,
      meta: CATEGORY_META[category],
      isBook,
      isSingleLegalMove,
      epBefore,
      epSecond,
      epAfter,
      epLoss,
      accLoss,
      reason,
    };
  }

  function emptyCounts() {
    const out = {};
    for (const k of CATEGORY_ORDER) out[k] = 0;
    return out;
  }

  const api = {
    CATEGORY_META,
    CATEGORY_ORDER,
    PIECE_VALUE,
    scoreToEffectiveCp,
    winAcc,
    classificationScale,
    expectedPoints,
    computeSideAccuracy,
    computePhaseAccuracy,
    staticExchangeEval,
    inspectTacticalMaterial,
    classifyMove,
    emptyCounts,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  global.CRP_CLASSIFIER = api;
})(typeof window !== 'undefined' ? window : globalThis);
