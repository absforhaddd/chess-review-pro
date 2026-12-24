// Chess Review Pro - Main UI Controller
(function (global) {
  'use strict';

  const SAMPLE_BENCHMARK_PGN = `[Site "Chess.com"]
[White "Anderrrrrrrrr2027"]
[Black "absrafod"]
[Result "0-1"]
[WhiteElo "457"]
[BlackElo "500"]
[TimeControl "600+5"]
1. e4 e5 2. Nf3 Nc6 3. Nc3 Bc5 4. d3 Nf6 5. d4 exd4 6. Nb5 Nxe4 7. Bg5 f6 8. Bf4 Nd6 9. Qe2+ Ne7 10. c4 a6 11. Nbxd4 Bb4+ 12. Nd2 b5 13. Qh5+ Nf7 14. Qf3 O-O 15. Qxa8 c6 16. Qa7 d5 17. Bc7 Bc5 18. Qb8 Qd7 19. Bd3 Bxd4 20. O-O Bxb2 21. Rab1 Bb7 22. Qxb7 Be5 23. cxd5 Bxc7 24. dxc6 Qxd3 25. Rb3 Qxd2 26. Qxc7 Ng6 27. Qd7 Qxa2 28. c7 Qc2 29. Rd3 Nfe5 30. Qd5+ Rf7 31. Qd8+ Rf8 32. Qxf8+ Kxf8 33. Rd8+ Ke7 34. c8=Q Qxc8 35. Rxc8 a5 36. f4 Nd7 37. f5 Ngf8 38. Re1+ Kf7 39. Re6 a4 40. Ra6 g6 41. fxg6+ hxg6 42. Rb8 Nxb8 43. h4 Nxa6 44. Kf1 a3 45. Ke1 a2 46. Kd2 a1=Q 47. Kc2 b4 48. Kb3 Qg1 49. h5 gxh5 50. g3 Nc7 51. g4 hxg4 52. Kxb4 g3 53. Kc4 Nce6 54. Kd5 Qh2 55. Kd6 g2+ 56. Kc6 g1=R 57. Kd5 Re1 58. Kc6 Ng5 59. Kd5 Ng6 60. Kd4 Qd2+ 61. Kc5 Re3 62. Kc4 Qc3+ 63. Kd5 Qd3+ 64. Kc6 Re4 65. Kc5 Rc4+ 66. Kb5 Qb3+ 67. Ka5 Ra4# 0-1`;

  const Storage = global.CRP_STORAGE;
  const Sounds = global.CRP_SOUNDS;
  const EngineMod = global.CRP_ENGINE;
  const Classifier = global.CRP_CLASSIFIER;
  const Analyzer = global.CRP_ANALYZER;
  const BoardMod = global.CRP_BOARD;
  const Pieces = global.CRP_PIECES;

  const params = new URLSearchParams(global.location ? global.location.search : '');
  const IS_EMBEDDED = Boolean(global.CRP_EMBEDDED) || params.get('embedded') === '1';

  const state = {
    settings: Storage.loadSettings(),
    openingsMap: null,
    engine: new EngineMod.StockfishEngine('engine/stockfish-19-lite-single.js'),
    sound: new Sounds.SoundManager(''),
    boardView: null,
    abortCtrl: null,
    report: null,
    plyIndex: 0, // 0 = starting position, 1..N = after move plyIndex
    flipped: false,
  };

  state.sound.setEnabled(state.settings.soundEnabled);

  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  function showView(name) {
    for (const v of ['home', 'analyzing', 'summary', 'review']) {
      const el = $('view-' + v);
      if (el) el.classList.toggle('hidden', v !== name);
    }
    const isHome = name === 'home';
    const isReview = name === 'review';
    $('btn-home').classList.toggle('hidden', isHome);
    $('btn-report-top').classList.toggle('hidden', !isReview);
    $('btn-eval-toggle').classList.toggle('hidden', !isReview);
    $('brand-header').classList.toggle('hidden', isReview);
  }

  async function ensureOpeningsLoaded() {
    if (state.openingsMap) return state.openingsMap;
    try {
      const resp = await fetch('data/openings-epd.json');
      if (resp.ok) {
        state.openingsMap = await resp.json();
      } else {
        state.openingsMap = {};
      }
    } catch (_) {
      state.openingsMap = {};
    }
    return state.openingsMap;
  }

  function updateModeButtons() {
    const buttons = document.querySelectorAll('#mode-selector .mode-btn');
    buttons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === state.settings.mode);
    });
  }

  function syncSettingsUI() {
    $('opt-sound').checked = state.settings.soundEnabled;
    $('opt-eval').checked = state.settings.showEvalBar;
    $('opt-arrows').checked = state.settings.showArrows;
    $('btn-eval-toggle').textContent = 'Eval: ' + (state.settings.showEvalBar ? 'ON' : 'OFF');
    $('eval-bar').classList.toggle('hidden', !state.settings.showEvalBar);
    $('btn-sound').textContent = state.settings.soundEnabled ? 'Sound: ON' : 'Sound: OFF';
  }

  async function refreshHistoryList() {
    const reports = await Storage.listReports(15);
    const card = $('history-card');
    const list = $('history-list');
    if (!reports || reports.length === 0) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');
    list.innerHTML = '';
    for (const r of reports) {
      const item = document.createElement('div');
      item.className = 'history-item';

      const main = document.createElement('div');
      main.className = 'history-main';
      main.innerHTML =
        '<div class="history-players">' + escapeHtml(r.white.name) + ' vs ' + escapeHtml(r.black.name) + '</div>' +
        '<div class="history-meta">' +
          r.white.accuracy.toFixed(1) + '% / ' + r.black.accuracy.toFixed(1) + '% · ' +
          escapeHtml(r.modeLabel || r.mode) + ' · ' + r.totalPlies + ' plies' +
        '</div>';
      main.addEventListener('click', () => {
        state.report = r;
        state.flipped = shouldDefaultFlip(r);
        renderSummary();
        showView('summary');
      });

      const del = document.createElement('button');
      del.className = 'btn btn-sm btn-danger';
      del.type = 'button';
      del.textContent = 'Del';
      del.addEventListener('click', async (e) => {
        e.stopPropagation();
        await Storage.deleteReport(r.id);
        refreshHistoryList();
      });

      item.appendChild(main);
      item.appendChild(del);
      list.appendChild(item);
    }
  }

  function shouldDefaultFlip(report) {
    // If Black won and White did not, or if user plays Black (absrafod/absforhadboss), default flip to Black
    const bName = String((report && report.black && report.black.name) || '').toLowerCase();
    if (bName.includes('absrafod') || bName.includes('absforhad')) return true;
    return false;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function startAnalysis(rawPgn) {
    const errEl = $('home-error');
    errEl.classList.add('hidden');
    const trimmed = String(rawPgn || '').trim();
    if (!trimmed) {
      errEl.textContent = 'Please paste a PGN first.';
      errEl.classList.remove('hidden');
      return;
    }

    // Check IndexedDB cache first
    const cacheId = Storage.hashPgn(trimmed, state.settings.mode);
    const cached = await Storage.getReport(cacheId);
    if (cached && cached.moves && cached.moves.length > 0) {
      state.report = cached;
      state.flipped = shouldDefaultFlip(cached);
      renderSummary();
      showView('summary');
      showToast('Loaded saved review from device');
      return;
    }

    showView('analyzing');
    $('progress-pct').textContent = '0%';
    $('progress-fill').style.width = '0%';
    $('progress-sub').textContent = 'Loading opening book and Stockfish 19 Lite...';

    state.abortCtrl = new AbortController();

    try {
      const openingsMap = await ensureOpeningsLoaded();
      const report = await Analyzer.analyzeGame({
        ChessCtor: global.Chess,
        engine: state.engine,
        openingsMap,
        rawPgn: trimmed,
        modeId: state.settings.mode,
        signal: state.abortCtrl.signal,
        onProgress: (p) => {
          $('progress-pct').textContent = p.percent + '%';
          $('progress-fill').style.width = p.percent + '%';
          $('progress-sub').textContent = 'Analyzing position ' + p.done + ' of ' + p.total + '...';
        },
      });

      report.id = cacheId;
      await Storage.saveReport(report);
      state.report = report;
      state.flipped = shouldDefaultFlip(report);
      renderSummary();
      showView('summary');
      refreshHistoryList();
    } catch (err) {
      if (err && err.message === 'CANCELLED') {
        showView('home');
        showToast('Analysis cancelled');
      } else {
        showView('home');
        errEl.textContent = (err && err.message) ? err.message : 'Analysis failed. Please check your PGN.';
        errEl.classList.remove('hidden');
      }
    } finally {
      state.abortCtrl = null;
    }
  }

  function renderEvalGraph(report) {
    const svg = $('summary-eval-graph');
    if (!svg || !report || !report.moves.length) return;
    const W = 300;
    const H = 76;
    const midY = H / 2;
    const moves = report.moves;
    const pts = [];

    for (let i = 0; i < moves.length; i++) {
      const x = moves.length === 1 ? W / 2 : (i / (moves.length - 1)) * W;
      const ratio = BoardMod.evalBarWhiteRatio(moves[i].evalWhitePov);
      const y = H - ratio * H;
      pts.push(x.toFixed(1) + ',' + y.toFixed(1));
    }

    const areaPath = 'M 0,' + H + ' L ' + pts.join(' L ') + ' L ' + W + ',' + H + ' Z';
    svg.innerHTML =
      '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="#3d3b37" />' +
      '<path d="' + areaPath + '" fill="#f0eee9" />' +
      '<line x1="0" y1="' + midY + '" x2="' + W + '" y2="' + midY + '" stroke="rgba(129,182,76,0.45)" stroke-width="1" />';
  }

  function renderSummary() {
    const r = state.report;
    if (!r) return;

    renderEvalGraph(r);
    $('summary-opening-line').textContent =
      (r.opening && r.opening.eco ? r.opening.eco + ': ' + r.opening.name : 'Opening') +
      ' · Result ' + r.result;

    $('sum-white-av').innerHTML = Pieces.wP;
    $('sum-black-av').innerHTML = Pieces.bP;
    $('sum-white-av').classList.toggle('winner-ring', r.result === '1-0');
    $('sum-black-av').classList.toggle('winner-ring', r.result === '0-1');

    $('sum-white-name').textContent = r.white.name;
    $('sum-black-name').textContent = r.black.name;
    $('sum-white-elo').textContent = r.white.elo ? '(' + r.white.elo + ')' : 'Unrated';
    $('sum-black-elo').textContent = r.black.elo ? '(' + r.black.elo + ')' : 'Unrated';

    $('sum-white-acc').textContent = r.white.accuracy.toFixed(1);
    $('sum-black-acc').textContent = r.black.accuracy.toFixed(1);

    const rowsEl = $('summary-cat-rows');
    rowsEl.innerHTML = '';
    for (const key of Classifier.CATEGORY_ORDER) {
      const meta = Classifier.CATEGORY_META[key];
      const row = document.createElement('div');
      row.className = 'cat-row';
      row.innerHTML =
        '<span class="cat-name">' + meta.label + '</span>' +
        '<span class="cat-num" style="color:' + meta.color + ';">' + r.white.counts[key] + '</span>' +
        '<span class="cat-icon" style="background:' + meta.color + ';">' + meta.symbol + '</span>' +
        '<span class="cat-num" style="color:' + meta.color + ';">' + r.black.counts[key] + '</span>';
      rowsEl.appendChild(row);
    }

    $('sum-white-rating').textContent = r.white.gameRatingLabel;
    $('sum-black-rating').textContent = r.black.gameRatingLabel;

    const fmtPhase = (v) => (v === null || v === undefined ? '-' : v.toFixed(1) + '%');
    $('phase-w-opening').textContent = fmtPhase(r.white.phases.opening);
    $('phase-b-opening').textContent = fmtPhase(r.black.phases.opening);
    $('phase-w-middlegame').textContent = fmtPhase(r.white.phases.middlegame);
    $('phase-b-middlegame').textContent = fmtPhase(r.black.phases.middlegame);
    $('phase-w-endgame').textContent = fmtPhase(r.white.phases.endgame);
    $('phase-b-endgame').textContent = fmtPhase(r.black.phases.endgame);

    $('summary-engine-meta').textContent =
      r.modeLabel + ' (Depth ' + r.depth + ') · ' + r.engineName + ' · ' + r.elapsedSec + 's';

    $('btn-flip-preview').textContent = state.flipped ? 'View: Black' : 'View: White';
  }

  function buildMoveStrip() {
    const strip = $('move-strip');
    const r = state.report;
    if (!strip || !r) return;
    strip.innerHTML = '';

    for (let i = 0; i < r.moves.length; i++) {
      const mv = r.moves[i];
      if (mv.color === 'w') {
        const num = document.createElement('span');
        num.className = 'move-num';
        num.textContent = mv.moveNumber + '.';
        strip.appendChild(num);
      }
      const meta = Classifier.CATEGORY_META[mv.category];
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'move-chip';
      chip.dataset.ply = String(i + 1);
      chip.innerHTML =
        '<span class="chip-dot" style="background:' + meta.color + ';"></span>' +
        '<span>' + escapeHtml(mv.san) + '</span>';
      chip.addEventListener('click', () => goToPly(i + 1, true));
      strip.appendChild(chip);
    }
  }

  function renderBoardAtCurrentPly(playSound) {
    const r = state.report;
    if (!r) return;

    state.boardView.setFlipped(state.flipped);
    const idx = state.plyIndex;
    const isStart = idx === 0;
    const mv = isStart ? null : r.moves[idx - 1];
    const fen = isStart ? r.startFen : mv.fenAfter;
    const meta = mv ? Classifier.CATEGORY_META[mv.category] : null;

    // Best move arrow shown on the current position: if we just stepped onto a move, show what was best instead of it (if inaccurate/mistake/miss/blunder)
    const showBestArrow = mv && ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(mv.category)
      ? mv.bestMoveUci
      : '';

    state.boardView.render({
      fen,
      lastMove: mv ? { from: mv.from, to: mv.to, category: mv.category, meta } : null,
      bestMoveUci: showBestArrow,
      showArrows: state.settings.showArrows,
      evalWhitePov: mv ? mv.evalWhitePov : { type: 'cp', value: 20 },
      evalText: mv ? mv.evalText : '+0.2',
    });

    // Coach card
    if (isStart) {
      $('coach-badge').style.background = '#81b64c';
      $('coach-badge').textContent = '★';
      $('coach-title').textContent = (r.opening && r.opening.eco ? r.opening.eco + ': ' + r.opening.name : 'Starting Position');
      $('coach-eval').textContent = '+0.2';
      $('coach-text').textContent = 'Tap Next (>) or swipe left on the board to step through your reviewed moves.';
    } else {
      $('coach-badge').style.background = meta.color;
      $('coach-badge').textContent = meta.symbol;
      $('coach-title').textContent = mv.san + ' is ' + meta.label;
      $('coach-eval').textContent = mv.evalText;
      $('coach-text').textContent = mv.coachText;
    }

    // Player bars + captured pieces
    const topIsWhite = state.flipped;
    const topPlayer = topIsWhite ? r.white : r.black;
    const botPlayer = topIsWhite ? r.black : r.white;

    $('top-player-pawn').innerHTML = topIsWhite ? Pieces.wP : Pieces.bP;
    $('bot-player-pawn').innerHTML = topIsWhite ? Pieces.bP : Pieces.wP;
    $('top-player-name').textContent = topPlayer.name + (topPlayer.elo ? ' (' + topPlayer.elo + ')' : '');
    $('bot-player-name').textContent = botPlayer.name + (botPlayer.elo ? ' (' + botPlayer.elo + ')' : '');

    const mat = BoardMod.computeMaterialDiff(fen);
    const renderCap = (el, list, advantage) => {
      let html = list.map((pk) => '<span class="bp-cap-piece">' + (Pieces[pk] || '') + '</span>').join('');
      if (advantage > 0) html += '<span class="bp-mat">+' + advantage + '</span>';
      el.innerHTML = html;
    };

    if (topIsWhite) {
      renderCap($('top-player-cap'), mat.capturedByWhite, mat.diff);
      renderCap($('bot-player-cap'), mat.capturedByBlack, -mat.diff);
    } else {
      renderCap($('top-player-cap'), mat.capturedByBlack, -mat.diff);
      renderCap($('bot-player-cap'), mat.capturedByWhite, mat.diff);
    }

    // Highlight active move chip
    const chips = document.querySelectorAll('#move-strip .move-chip');
    chips.forEach((c) => {
      const active = parseInt(c.dataset.ply, 10) === idx;
      c.classList.toggle('active', active);
      if (active) {
        c.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }
    });

    $('btn-prev').disabled = idx <= 0;
    $('btn-reset').disabled = idx <= 0;
    $('btn-next').disabled = idx >= r.moves.length;

    if (playSound && mv) {
      state.sound.playForMove(mv);
    }
  }

  function goToPly(nextIdx, playSound) {
    if (!state.report) return;
    const clamped = Math.max(0, Math.min(state.report.moves.length, nextIdx));
    state.plyIndex = clamped;
    renderBoardAtCurrentPly(playSound);
  }

  function wireEvents() {
    // Unlock audio on first pointer interaction
    const unlockOnce = () => {
      state.sound.unlock();
      document.removeEventListener('pointerdown', unlockOnce);
    };
    document.addEventListener('pointerdown', unlockOnce, { passive: true });

    $('btn-load-sample').addEventListener('click', () => {
      $('pgn-input').value = SAMPLE_BENCHMARK_PGN;
      showToast('Loaded 67-move benchmark PGN');
    });

    $('btn-clear-pgn').addEventListener('click', () => {
      $('pgn-input').value = '';
      $('home-error').classList.add('hidden');
    });

    document.querySelectorAll('#mode-selector .mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.settings = Storage.saveSettings({ mode: btn.dataset.mode });
        updateModeButtons();
      });
    });

    $('btn-analyze').addEventListener('click', () => startAnalysis($('pgn-input').value));

    $('btn-cancel-analysis').addEventListener('click', () => {
      if (state.abortCtrl) state.abortCtrl.abort();
    });

    $('btn-home').addEventListener('click', () => {
      if (IS_EMBEDDED) {
        global.location.href = 'index.html?from=review';
      } else {
        showView('home');
      }
    });

    $('btn-report-top').addEventListener('click', () => showView('summary'));

    $('btn-flip-preview').addEventListener('click', () => {
      state.flipped = !state.flipped;
      $('btn-flip-preview').textContent = state.flipped ? 'View: Black' : 'View: White';
    });

    $('btn-copy-json').addEventListener('click', async () => {
      if (!state.report) return;
      try {
        await navigator.clipboard.writeText(JSON.stringify(state.report, null, 2));
        showToast('JSON report copied to clipboard');
      } catch (_) {
        showToast('Could not access clipboard');
      }
    });

    $('btn-start-review').addEventListener('click', () => {
      state.plyIndex = 0;
      buildMoveStrip();
      showView('review');
      renderBoardAtCurrentPly(false);
    });

    $('btn-flip').addEventListener('click', () => {
      state.flipped = !state.flipped;
      renderBoardAtCurrentPly(false);
    });

    $('btn-sound').addEventListener('click', () => {
      const next = !state.settings.soundEnabled;
      state.settings = Storage.saveSettings({ soundEnabled: next });
      state.sound.setEnabled(next);
      syncSettingsUI();
    });

    $('btn-eval-toggle').addEventListener('click', () => {
      const next = !state.settings.showEvalBar;
      state.settings = Storage.saveSettings({ showEvalBar: next });
      syncSettingsUI();
    });

    $('btn-prev').addEventListener('click', () => goToPly(state.plyIndex - 1, true));
    $('btn-next').addEventListener('click', () => goToPly(state.plyIndex + 1, true));
    $('btn-reset').addEventListener('click', () => goToPly(0, false));

    // Settings modal
    $('btn-settings').addEventListener('click', () => $('settings-modal').classList.remove('hidden'));
    $('btn-close-settings').addEventListener('click', () => $('settings-modal').classList.add('hidden'));
    $('settings-modal').addEventListener('click', (e) => {
      if (e.target === $('settings-modal')) $('settings-modal').classList.add('hidden');
    });

    $('opt-sound').addEventListener('change', (e) => {
      state.settings = Storage.saveSettings({ soundEnabled: e.target.checked });
      state.sound.setEnabled(e.target.checked);
      syncSettingsUI();
    });
    $('opt-eval').addEventListener('change', (e) => {
      state.settings = Storage.saveSettings({ showEvalBar: e.target.checked });
      syncSettingsUI();
    });
    $('opt-arrows').addEventListener('change', (e) => {
      state.settings = Storage.saveSettings({ showArrows: e.target.checked });
      renderBoardAtCurrentPly(false);
    });

    // Keyboard navigation in review view
    document.addEventListener('keydown', (e) => {
      if ($('view-review').classList.contains('hidden')) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); goToPly(state.plyIndex + 1, true); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); goToPly(state.plyIndex - 1, true); }
      else if (e.key === 'Home') { e.preventDefault(); goToPly(0, false); }
      else if (e.key === 'End' && state.report) { e.preventDefault(); goToPly(state.report.moves.length, true); }
      else if (e.key === 'f' || e.key === 'F') { state.flipped = !state.flipped; renderBoardAtCurrentPly(false); }
    });

    // Mobile horizontal swipe on board
    let touchStartX = 0;
    const wrap = $('board-wrap');
    wrap.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches.length === 1) touchStartX = e.touches[0].clientX;
    }, { passive: true });
    wrap.addEventListener('touchend', (e) => {
      if (!e.changedTouches || e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      if (dx < -40) goToPly(state.plyIndex + 1, true);
      else if (dx > 40) goToPly(state.plyIndex - 1, true);
    }, { passive: true });
  }

  function boot() {
    state.boardView = new BoardMod.BoardView(
      $('chess-board'),
      $('board-overlay'),
      $('eval-fill'),
      $('eval-lbl-top'),
      $('eval-lbl-bot')
    );

    updateModeButtons();
    syncSettingsUI();
    wireEvents();
    refreshHistoryList();

    // Support Train and Grow handoff (?autoload=1 + localStorage tg_pending_review_pgn)
    const pendingPgn = Storage.consumePendingHandoffPgn();
    if (pendingPgn) {
      $('pgn-input').value = pendingPgn;
      if (params.get('autoload') === '1') {
        startAnalysis(pendingPgn);
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(typeof window !== 'undefined' ? window : globalThis);
