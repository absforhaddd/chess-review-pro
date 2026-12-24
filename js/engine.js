// Chess Review Pro - Stockfish 19 Lite Single WASM Engine Manager
// Pure local worker, Threads=1, Hash=16MB (8MB on <=2GB RAM), 2s tab-suspend heartbeat watchdog, Wake Lock, pagehide cleanup
(function (global) {
  'use strict';

  const SEARCH_MODES = {
    fast:     { id: 'fast',     label: 'Fast',     depth: 12, multiPv: 2, timeoutMs: 12000, desc: 'Depth 12 · MultiPV 2 · Quickest on phone' },
    balanced: { id: 'balanced', label: 'Balanced', depth: 14, multiPv: 2, timeoutMs: 14000, desc: 'Depth 14 · MultiPV 2 · Recommended default' },
    deep:     { id: 'deep',     label: 'Deep',     depth: 16, multiPv: 3, timeoutMs: 18000, desc: 'Depth 16 · Smart MultiPV 3 · Closest to Chess.com' },
  };

  /**
   * Parse a UCI "info" line.
   * Strictly ignores lowerbound / upperbound aspirational window lines.
   */
  function parseUciInfoLine(line) {
    if (!line || !line.startsWith('info ')) return null;
    if (line.includes(' lowerbound') || line.includes(' upperbound')) return null;
    if (!line.includes(' score ') || !line.includes(' pv ')) return null;

    const depthMatch = line.match(/\bdepth\s+(\d+)/);
    const mpvMatch = line.match(/\bmultipv\s+(\d+)/);
    const scoreMatch = line.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
    const pvMatch = line.match(/\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?(?:\s+[a-h][1-8][a-h][1-8][qrbn]?)*)/);

    if (!depthMatch || !scoreMatch || !pvMatch) return null;

    const pvMoves = pvMatch[1].trim().split(/\s+/);
    return {
      depth: parseInt(depthMatch[1], 10),
      multipv: mpvMatch ? parseInt(mpvMatch[1], 10) : 1,
      score: {
        type: scoreMatch[1], // 'cp' | 'mate'
        value: parseInt(scoreMatch[2], 10), // always from side-to-move POV
      },
      move: pvMoves[0],
      pv: pvMoves,
    };
  }

  function preferredHashMb() {
    try {
      const mem = typeof navigator !== 'undefined' && navigator.deviceMemory;
      if (typeof mem === 'number' && mem <= 2) return 8;
    } catch (_) {
      // Ignore
    }
    return 16;
  }

  class WakeLockHelper {
    constructor() {
      this._lock = null;
      this._wanted = false;
      this._onVis = this._onVisibilityChange.bind(this);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', this._onVis);
      }
    }

    async acquire() {
      this._wanted = true;
      if (typeof navigator === 'undefined' || !navigator.wakeLock || !navigator.wakeLock.request) return;
      try {
        if (this._lock) return;
        this._lock = await navigator.wakeLock.request('screen');
        this._lock.addEventListener('release', () => {
          this._lock = null;
        });
      } catch (_) {
        // Ignore unsupported or denied wake lock
      }
    }

    async release() {
      this._wanted = false;
      try {
        if (this._lock) {
          await this._lock.release();
          this._lock = null;
        }
      } catch (_) {
        this._lock = null;
      }
    }

    _onVisibilityChange() {
      if (this._wanted && typeof document !== 'undefined' && document.visibilityState === 'visible') {
        this.acquire();
      }
    }
  }

  class StockfishEngine {
    constructor(scriptPath) {
      this.scriptPath = scriptPath || 'engine/stockfish-19-lite-single.js';
      this.worker = null;
      this.ready = false;
      this.supportedOptions = new Set();
      this._pendingReject = null;
      this._currentCancel = null;
      this._wakeLock = new WakeLockHelper();
      this._listeners = new Set();

      if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', () => this.terminate());
      }
    }

    _attachMessageHandler() {
      if (!this.worker) return;
      this.worker.onmessage = (ev) => {
        const raw = typeof ev.data === 'string' ? ev.data : String(ev.data || '');
        const lines = raw.split(/\r?\n/);
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          for (const fn of Array.from(this._listeners)) {
            fn(trimmed);
          }
        }
      };
      this.worker.onerror = (err) => {
        if (this._pendingReject) {
          const rej = this._pendingReject;
          this._pendingReject = null;
          rej(new Error('Stockfish worker error: ' + (err && err.message ? err.message : 'unknown')));
        }
      };
    }

    _send(cmd) {
      if (!this.worker) throw new Error('Stockfish worker not initialized');
      this.worker.postMessage(cmd);
    }

    _waitFor(predicate, timeoutMs) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this._listeners.delete(onLine);
          reject(new Error('Engine startup timed out'));
        }, timeoutMs || 20000);

        const onLine = (line) => {
          if (predicate(line)) {
            clearTimeout(timer);
            this._listeners.delete(onLine);
            resolve(line);
          }
        };
        this._listeners.add(onLine);
      });
    }

    async init() {
      if (this.worker && this.ready) return;
      this.terminate();

      this.worker = new Worker(this.scriptPath);
      this._attachMessageHandler();

      this.supportedOptions.clear();
      const optionCollector = (line) => {
        const m = line.match(/^option name ([^]+?) type /);
        if (m) this.supportedOptions.add(m[1].trim());
      };
      this._listeners.add(optionCollector);

      const uciOk = this._waitFor((l) => l === 'uciok', 25000);
      this._send('uci');
      await uciOk;
      this._listeners.delete(optionCollector);

      // Dynamically apply only supported UCI options
      if (this.supportedOptions.has('Threads')) {
        this._send('setoption name Threads value 1');
      }
      if (this.supportedOptions.has('Hash')) {
        this._send('setoption name Hash value ' + preferredHashMb());
      }
      if (this.supportedOptions.has('UCI_ShowWDL')) {
        this._send('setoption name UCI_ShowWDL value false');
      }

      const readyOk = this._waitFor((l) => l === 'readyok', 15000);
      this._send('isready');
      await readyOk;
      this.ready = true;
    }

    async newGame() {
      await this.init();
      const readyOk = this._waitFor((l) => l === 'readyok', 10000);
      this._send('ucinewgame');
      this._send('isready');
      await readyOk;
    }

    async acquireWakeLock() {
      await this._wakeLock.acquire();
    }

    async releaseWakeLock() {
      await this._wakeLock.release();
    }

    /**
     * Evaluate a single FEN position at fixed target depth with MultiPV.
     * Uses a 2000ms tab-suspend-aware heartbeat watchdog:
     * if wall-clock elapsed > 3 * tickMs, the phone was sleeping/backgrounded so we do NOT count sleep time toward timeout.
     */
    async evaluatePosition(fen, opts) {
      await this.init();
      const depth = (opts && opts.depth) || 14;
      const multiPv = (opts && opts.multiPv) || 2;
      const timeoutMs = (opts && opts.timeoutMs) || 14000;
      const abortSignal = opts && opts.signal;

      if (abortSignal && abortSignal.aborted) {
        throw new Error('CANCELLED');
      }

      if (this.supportedOptions.has('MultiPV')) {
        this._send('setoption name MultiPV value ' + multiPv);
      }

      return new Promise((resolve, reject) => {
        const bestByMpv = new Map();
        let activeMs = 0;
        let lastTick = Date.now();
        const TICK_MS = 2000;
        let finished = false;

        const cleanup = () => {
          finished = true;
          clearInterval(heartbeat);
          this._listeners.delete(onLine);
          if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
          this._pendingReject = null;
          this._currentCancel = null;
        };

        const finishWithLines = () => {
          const lines = Array.from(bestByMpv.values()).sort((a, b) => a.multipv - b.multipv);
          if (lines.length === 0) {
            reject(new Error('Engine returned no valid evaluation lines'));
            return;
          }
          resolve({
            fen,
            turn: fen.split(' ')[1] || 'w',
            depth: lines[0].depth,
            lines,
          });
        };

        const onAbort = () => {
          if (finished) return;
          cleanup();
          // Hard terminate + recreate guarantees zero leaked search state
          this.terminate();
          reject(new Error('CANCELLED'));
        };

        if (abortSignal) {
          abortSignal.addEventListener('abort', onAbort, { once: true });
        }

        const onLine = (line) => {
          if (finished) return;
          if (line.startsWith('info ')) {
            const parsed = parseUciInfoLine(line);
            if (parsed) {
              const prev = bestByMpv.get(parsed.multipv);
              if (!prev || parsed.depth >= prev.depth) {
                bestByMpv.set(parsed.multipv, parsed);
              }
            }
          } else if (line.startsWith('bestmove ')) {
            cleanup();
            finishWithLines();
          }
        };

        const heartbeat = setInterval(() => {
          if (finished) return;
          const now = Date.now();
          const delta = now - lastTick;
          lastTick = now;
          // Tab-suspend awareness: if phone slept (> 3 * tickMs), pause timer instead of timing out
          if (delta > TICK_MS * 3) {
            return;
          }
          activeMs += delta;
          if (activeMs >= timeoutMs) {
            try {
              this._send('stop');
            } catch (_) {
              cleanup();
              reject(new Error('Engine watchdog stop failed'));
            }
          }
        }, TICK_MS);

        this._pendingReject = (err) => {
          if (finished) return;
          cleanup();
          reject(err);
        };
        this._currentCancel = onAbort;

        this._listeners.add(onLine);
        this._send('position fen ' + fen);
        this._send('go depth ' + depth);
      });
    }

    terminate() {
      if (this.worker) {
        try {
          this.worker.terminate();
        } catch (_) {
          // Ignore
        }
        this.worker = null;
      }
      this.ready = false;
      this._listeners.clear();
      this._pendingReject = null;
      this._currentCancel = null;
    }
  }

  const api = {
    SEARCH_MODES,
    parseUciInfoLine,
    preferredHashMb,
    StockfishEngine,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  global.CRP_ENGINE = api;
})(typeof window !== 'undefined' ? window : globalThis);
