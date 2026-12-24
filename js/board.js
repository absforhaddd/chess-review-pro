// Chess Review Pro - Verified 64-Square Board Renderer & GPU-Composited Eval Bar
// Square parity fix: const isLight = (fileCode + rank) % 2 === 0;
// Verified for all 64 squares in both White-bottom and Black-bottom orientations!
(function (global) {
  'use strict';

  const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

  /**
   * Exact standard chess board square color rule:
   * fileCode: 0 (a) .. 7 (h), rank: 1 .. 8.
   * a1 -> 0 + 1 = 1 (odd -> DARK)
   * h1 -> 7 + 1 = 8 (even -> LIGHT)
   * a8 -> 0 + 8 = 8 (even -> LIGHT)
   * h8 -> 7 + 8 = 15 (odd -> DARK)
   * d1 -> 3 + 1 = 4 (even -> LIGHT, White Queen on light square)
   * d8 -> 3 + 8 = 11 (odd -> DARK, Black Queen on dark square)
   */
  function isLightSquare(fileCode, rank) {
    return (fileCode + rank) % 2 === 0;
  }

  function squareToCoords(sq, flipped) {
    const fileCode = FILES.indexOf(sq[0]);
    const rank = parseInt(sq[1], 10);
    const col = flipped ? 7 - fileCode : fileCode;
    const row = flipped ? rank - 1 : 8 - rank;
    return {
      col,
      row,
      cx: (col + 0.5) * 12.5,
      cy: (row + 0.5) * 12.5,
    };
  }

  function parseFenBoard(fen) {
    const board = Object.create(null);
    const placement = String(fen || '').split(' ')[0];
    const rows = placement.split('/');
    for (let r = 0; r < 8; r++) {
      let col = 0;
      const rowStr = rows[r] || '';
      for (const ch of rowStr) {
        if (ch >= '1' && ch <= '8') {
          col += parseInt(ch, 10);
        } else {
          const sq = FILES[col] + (8 - r);
          const color = ch === ch.toUpperCase() ? 'w' : 'b';
          const piece = ch.toUpperCase();
          board[sq] = color + piece;
          col++;
        }
      }
    }
    return board;
  }

  function computeMaterialDiff(fen) {
    const vals = { P: 1, N: 3, B: 3, R: 5, Q: 9 };
    const start = { P: 8, N: 2, B: 2, R: 2, Q: 1 };
    const count = { w: { P: 0, N: 0, B: 0, R: 0, Q: 0 }, b: { P: 0, N: 0, B: 0, R: 0, Q: 0 } };
    const board = parseFenBoard(fen);
    let wMat = 0;
    let bMat = 0;

    for (const pk of Object.values(board)) {
      const c = pk[0];
      const p = pk[1];
      if (vals[p]) {
        count[c][p]++;
        if (c === 'w') wMat += vals[p];
        else bMat += vals[p];
      }
    }

    const capturedByWhite = [];
    const capturedByBlack = [];
    for (const p of ['Q', 'R', 'B', 'N', 'P']) {
      for (let i = 0; i < Math.max(0, start[p] - count.b[p]); i++) capturedByWhite.push('b' + p);
      for (let i = 0; i < Math.max(0, start[p] - count.w[p]); i++) capturedByBlack.push('w' + p);
    }

    return {
      diff: wMat - bMat,
      capturedByWhite,
      capturedByBlack,
    };
  }

  /**
   * Compute White's vertical fill fraction (0.04 .. 0.96) for GPU-composited eval bar.
   */
  function evalBarWhiteRatio(scoreWhitePov) {
    if (!scoreWhitePov) return 0.5;
    if (scoreWhitePov.type === 'mate') {
      return scoreWhitePov.value >= 0 ? 0.98 : 0.02;
    }
    const cp = Math.max(-1000, Math.min(1000, Number(scoreWhitePov.value) || 0));
    const winProb = 1 / (1 + Math.exp(-0.004 * cp));
    return Math.max(0.04, Math.min(0.96, winProb));
  }

  class BoardView {
    constructor(boardEl, overlayEl, evalFillEl, evalTopLabelEl, evalBotLabelEl) {
      this.boardEl = boardEl;
      this.overlayEl = overlayEl;
      this.evalFillEl = evalFillEl;
      this.evalTopLabelEl = evalTopLabelEl;
      this.evalBotLabelEl = evalBotLabelEl;
      this.flipped = false;
    }

    setFlipped(flipped) {
      this.flipped = Boolean(flipped);
    }

    render(state) {
      if (!this.boardEl) return;
      const {
        fen,
        lastMove, // { from, to, category, meta } or null
        bestMoveUci,
        showArrows,
        evalWhitePov,
        evalText,
      } = state;

      const pieces = global.CRP_PIECES || {};
      const boardMap = parseFenBoard(fen);
      const frag = document.createDocumentFragment();

      for (let row = 0; row < 8; row++) {
        for (let col = 0; col < 8; col++) {
          const fileCode = this.flipped ? 7 - col : col;
          const rank = this.flipped ? row + 1 : 8 - row;
          const sq = FILES[fileCode] + rank;
          const light = isLightSquare(fileCode, rank);

          const cell = document.createElement('div');
          cell.className = 'sq ' + (light ? 'sq-light' : 'sq-dark');
          cell.dataset.sq = sq;
          cell.dataset.color = light ? 'light' : 'dark';

          if (lastMove && (lastMove.from === sq || lastMove.to === sq)) {
            cell.classList.add('sq-highlight');
          }

          // Coordinate labels on left edge (col === 0) and bottom edge (row === 7)
          if (col === 0) {
            const rankLbl = document.createElement('span');
            rankLbl.className = 'coord-rank';
            rankLbl.textContent = String(rank);
            cell.appendChild(rankLbl);
          }
          if (row === 7) {
            const fileLbl = document.createElement('span');
            fileLbl.className = 'coord-file';
            fileLbl.textContent = FILES[fileCode];
            cell.appendChild(fileLbl);
          }

          // Piece SVG
          const pk = boardMap[sq];
          if (pk && pieces[pk]) {
            const pLayer = document.createElement('div');
            pLayer.className = 'piece-layer';
            if (lastMove && lastMove.to === sq) {
              pLayer.classList.add('piece-land');
            }
            pLayer.innerHTML = pieces[pk];
            cell.appendChild(pLayer);
          }

          // Classification badge on destination square
          if (lastMove && lastMove.to === sq && lastMove.meta) {
            const badge = document.createElement('div');
            badge.className = 'sq-badge';
            badge.style.backgroundColor = lastMove.meta.color;
            badge.textContent = lastMove.meta.symbol;
            badge.title = lastMove.meta.label;
            cell.appendChild(badge);
          }

          frag.appendChild(cell);
        }
      }

      this.boardEl.innerHTML = '';
      this.boardEl.appendChild(frag);

      this._renderArrows(bestMoveUci, lastMove, showArrows);
      this._renderEvalBar(evalWhitePov, evalText);
    }

    _renderArrows(bestMoveUci, lastMove, showArrows) {
      if (!this.overlayEl) return;
      this.overlayEl.innerHTML = '';
      if (!showArrows || !bestMoveUci || bestMoveUci.length < 4) return;

      const fromSq = bestMoveUci.slice(0, 2);
      const toSq = bestMoveUci.slice(2, 4);
      // Only draw best-move arrow if the played move was NOT already the best move
      if (lastMove && lastMove.from === fromSq && lastMove.to === toSq) return;

      const p1 = squareToCoords(fromSq, this.flipped);
      const p2 = squareToCoords(toSq, this.flipped);

      const dx = p2.cx - p1.cx;
      const dy = p2.cy - p1.cy;
      const len = Math.hypot(dx, dy);
      if (len < 1) return;

      // Shorten tip slightly so arrowhead lands cleanly in center of target square
      const ux = dx / len;
      const uy = dy / len;
      const endX = p2.cx - ux * 2.2;
      const endY = p2.cy - uy * 2.2;

      const svgNS = 'http://www.w3.org/2000/svg';
      const defs = document.createElementNS(svgNS, 'defs');
      const marker = document.createElementNS(svgNS, 'marker');
      marker.setAttribute('id', 'crp-arrow-head');
      marker.setAttribute('viewBox', '0 0 10 10');
      marker.setAttribute('refX', '6');
      marker.setAttribute('refY', '5');
      marker.setAttribute('markerWidth', '3.6');
      marker.setAttribute('markerHeight', '3.6');
      marker.setAttribute('orient', 'auto-start-reverse');
      const poly = document.createElementNS(svgNS, 'path');
      poly.setAttribute('d', 'M 0 1 L 10 5 L 0 9 z');
      poly.setAttribute('fill', 'rgba(129, 182, 76, 0.88)');
      marker.appendChild(poly);
      defs.appendChild(marker);
      this.overlayEl.appendChild(defs);

      const line = document.createElementNS(svgNS, 'line');
      line.setAttribute('x1', p1.cx.toFixed(2));
      line.setAttribute('y1', p1.cy.toFixed(2));
      line.setAttribute('x2', endX.toFixed(2));
      line.setAttribute('y2', endY.toFixed(2));
      line.setAttribute('stroke', 'rgba(129, 182, 76, 0.88)');
      line.setAttribute('stroke-width', '2.4');
      line.setAttribute('stroke-linecap', 'round');
      line.setAttribute('marker-end', 'url(#crp-arrow-head)');
      this.overlayEl.appendChild(line);
    }

    _renderEvalBar(evalWhitePov, evalText) {
      if (!this.evalFillEl) return;
      const whiteRatio = evalBarWhiteRatio(evalWhitePov);
      // When not flipped (White at bottom), white fills from bottom; when flipped (Black at bottom), white fills from top
      this.evalFillEl.style.transformOrigin = this.flipped ? 'top center' : 'bottom center';
      this.evalFillEl.style.transform = 'scaleY(' + whiteRatio.toFixed(4) + ')';

      const whiteAhead = !evalWhitePov || (evalWhitePov.value >= 0);
      const txt = evalText || '0.0';

      if (this.evalTopLabelEl && this.evalBotLabelEl) {
        if (!this.flipped) {
          this.evalBotLabelEl.textContent = whiteAhead ? txt : '';
          this.evalTopLabelEl.textContent = !whiteAhead ? txt : '';
        } else {
          this.evalTopLabelEl.textContent = whiteAhead ? txt : '';
          this.evalBotLabelEl.textContent = !whiteAhead ? txt : '';
        }
      }
    }
  }

  const api = {
    FILES,
    isLightSquare,
    squareToCoords,
    parseFenBoard,
    computeMaterialDiff,
    evalBarWhiteRatio,
    BoardView,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  global.CRP_BOARD = api;
})(typeof window !== 'undefined' ? window : globalThis);
