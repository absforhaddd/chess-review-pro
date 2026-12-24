// Chess Review Pro - Custom Wooden Chess Audio Engine
// All 7 custom MP3 assets + "gameOver" drop-in alias for Train and Grow compatibility
(function (global) {
  'use strict';

  const SOUND_FILES = {
    move: 'assets/sounds/move.mp3',
    capture: 'assets/sounds/capture.mp3',
    castle: 'assets/sounds/castle.mp3',
    check: 'assets/sounds/check.mp3',
    promote: 'assets/sounds/promote.mp3',
    illegal: 'assets/sounds/illegal.mp3',
    game_end: 'assets/sounds/game_end.mp3',
    gameOver: 'assets/sounds/game_end.mp3',
  };

  class SoundManager {
    constructor(basePath) {
      this.basePath = basePath || '';
      this.enabled = true;
      this.unlocked = false;
      this.pool = Object.create(null);
      this._initPool();
    }

    _initPool() {
      if (typeof Audio === 'undefined') return;
      const canonical = ['move', 'capture', 'castle', 'check', 'promote', 'illegal', 'game_end'];
      for (const key of canonical) {
        const audio = new Audio(this.basePath + SOUND_FILES[key]);
        audio.preload = 'auto';
        this.pool[key] = audio;
      }
      this.pool.gameOver = this.pool.game_end;
    }

    setEnabled(flag) {
      this.enabled = Boolean(flag);
    }

    unlock() {
      if (this.unlocked || typeof Audio === 'undefined') return;
      this.unlocked = true;
      try {
        const a = this.pool.move;
        if (a) {
          a.muted = true;
          const p = a.play();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              a.pause();
              a.currentTime = 0;
              a.muted = false;
            }).catch(() => {
              a.muted = false;
            });
          } else {
            a.muted = false;
          }
        }
      } catch (_) {
        // Ignore browser autoplay restrictions
      }
    }

    play(name) {
      if (!this.enabled || typeof Audio === 'undefined') return false;
      const canonical = name === 'gameOver' ? 'game_end' : name;
      const base = this.pool[canonical];
      if (!base) return false;
      try {
        // Clone node so rapid scrubbing plays cleanly without clipping
        const inst = base.cloneNode();
        inst.volume = 0.88;
        const p = inst.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {});
        }
        return true;
      } catch (_) {
        return false;
      }
    }

    /**
     * Pick the exact sound for a reviewed chess move.
     * Supports castle.mp3, promote.mp3, check.mp3, capture.mp3, game_end.mp3, move.mp3.
     */
    static soundTypeForMove(moveObj) {
      if (!moveObj) return 'move';
      const san = String(moveObj.san || '');
      const flags = String(moveObj.flags || '');
      if (san.endsWith('#') || moveObj.isCheckmate || moveObj.isGameOver) {
        return 'game_end';
      }
      if (san.endsWith('+') || moveObj.isCheck) {
        return 'check';
      }
      if (flags.includes('p') || san.includes('=') || Boolean(moveObj.promotion)) {
        return 'promote';
      }
      if (flags.includes('k') || flags.includes('q') || san.startsWith('O-O')) {
        return 'castle';
      }
      if (flags.includes('c') || flags.includes('e') || san.includes('x') || Boolean(moveObj.captured)) {
        return 'capture';
      }
      return 'move';
    }

    playForMove(moveObj) {
      return this.play(SoundManager.soundTypeForMove(moveObj));
    }
  }

  const api = { SoundManager, SOUND_FILES };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  global.CRP_SOUNDS = api;
})(typeof window !== 'undefined' ? window : globalThis);
