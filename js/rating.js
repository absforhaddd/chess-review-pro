// Chess Review Pro - Elo-Anchored Game Rating & Monotonic Scalachess Phase Divider
(function (global) {
  'use strict';

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function roundToNearest50(val) {
    return Math.round(val / 50) * 50;
  }

  /**
   * Parse outcome for a side ('w' or 'b') from PGN Result header.
   * Returns 1 (win), 0.5 (draw), 0 (loss), or null (unknown).
   */
  function outcomeForSide(resultStr, side) {
    const r = String(resultStr || '').trim();
    if (r === '1-0') return side === 'w' ? 1 : 0;
    if (r === '0-1') return side === 'b' ? 1 : 0;
    if (r === '1/2-1/2') return 0.5;
    return null;
  }

  /**
   * Compute Chess.com-style Game Rating (100 to 3500, nearest 50).
   * - Under 6 total moves (12 plies): returns { rating: null, label: 'Not enough moves' }
   * - Mode A (PGN Elo present):
   *     expectedAcc = clamp(64 + elo / 100 + colorAdj, 62, 96) (+0.56 W, -0.56 B)
   *     outcomeAdj = +150 win / 0 draw / -150 loss
   *     raw = elo + 20 * (acc - expectedAcc) + outcomeAdj
   *     blended by sampleFactor = clamp(nonBook / 18, 0.35, 1.0) toward elo
   * - Mode B (No PGN Elo):
   *     pure = 100 + 2700 * (max(0, acc - 35) / 65) ^ 1.85 + outcomeAdjNoElo (+/- 80)
   *     blended by sampleFactor toward 1200, clamped [100, 3200]
   */
  function computeGameRating(params) {
    const {
      side, // 'w' | 'b'
      accuracy, // 0..100
      elo, // finite number or null
      result, // '1-0' | '0-1' | '1/2-1/2' | '*'
      totalPlies, // total half-moves in the game
      nonBookCount, // scored non-book moves for this side
    } = params;

    const fullMoves = Math.floor((totalPlies || 0) / 2);
    if (fullMoves < 6 && (totalPlies || 0) < 11) {
      return { rating: null, label: 'Not enough moves' };
    }

    const acc = clamp(Number.isFinite(accuracy) ? accuracy : 50, 0, 100);
    const out = outcomeForSide(result, side);
    const sampleFactor = clamp((nonBookCount || 0) / 18, 0.35, 1.0);

    const parsedElo = Number(elo);
    const hasElo = Number.isFinite(parsedElo) && parsedElo >= 100 && parsedElo <= 3500;

    if (hasElo) {
      const colorAdj = side === 'w' ? 0.56 : -0.56;
      const expectedAcc = clamp(64 + parsedElo / 100 + colorAdj, 62, 96);
      const outcomeAdj = out === 1 ? 150 : out === 0 ? -150 : 0;
      const raw = parsedElo + 20 * (acc - expectedAcc) + outcomeAdj;
      const blended = parsedElo + sampleFactor * (raw - parsedElo);
      const finalRating = clamp(roundToNearest50(blended), 100, 3500);
      return { rating: finalRating, label: String(finalRating) };
    }

    // Mode B: Unrated / no PGN Elo
    const norm = Math.max(0, acc - 35) / 65;
    const outcomeAdjNoElo = out === 1 ? 80 : out === 0 ? -80 : 0;
    const pure = 100 + 2700 * Math.pow(norm, 1.85) + outcomeAdjNoElo;
    const blended = 1200 + sampleFactor * (pure - 1200);
    const finalRating = clamp(roundToNearest50(blended), 100, 3200);
    return { rating: finalRating, label: String(finalRating) };
  }

  /**
   * Monotonic scalachess-inspired Game Phase Divider.
   * Assigns each move one of 'opening' | 'middlegame' | 'endgame'.
   * Transitions are strictly monotonic: opening -> middlegame -> endgame.
   */
  function countMajorsAndMinors(fen) {
    const board = String(fen || '').split(' ')[0];
    let majorsMinors = 0;
    let backRankWhite = 0;
    let backRankBlack = 0;
    const rows = board.split('/');
    for (let r = 0; r < rows.length; r++) {
      for (const ch of rows[r]) {
        if ('NBRQnbrq'.includes(ch)) {
          majorsMinors++;
          if (r === 7 && 'NBRQ'.includes(ch)) backRankWhite++;
          if (r === 0 && 'nbrq'.includes(ch)) backRankBlack++;
        }
      }
    }
    return { majorsMinors, backRankWhite, backRankBlack };
  }

  function assignGamePhases(moves) {
    let phase = 'opening';
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const stats = countMajorsAndMinors(m.fenAfter || m.fenBefore);
      if (phase === 'opening') {
        const leftBook = !m.isBook && i >= 12;
        const developedOrTraded =
          stats.majorsMinors <= 10 ||
          (stats.backRankWhite <= 2 && stats.backRankBlack <= 2) ||
          i >= 20;
        if (leftBook || developedOrTraded) {
          phase = 'middlegame';
        }
      }
      if (phase !== 'endgame') {
        if (stats.majorsMinors <= 6) {
          phase = 'endgame';
        }
      }
      m.phase = phase;
    }
    return moves;
  }

  const api = {
    computeGameRating,
    assignGamePhases,
    outcomeForSide,
    roundToNearest50,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  global.CRP_RATING = api;
})(typeof window !== 'undefined' ? window : globalThis);
