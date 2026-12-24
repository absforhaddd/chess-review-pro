# Chess Review Pro

Standalone, mobile-first PGN-to-Game-Review static web app built for $0 GitHub Pages hosting and 4 GB RAM Android phones (plus iOS Safari).

## Key Features
- **100% Local Stockfish 19 Lite WASM**: Runs offline in a single persistent Web Worker (`Threads = 1`, `Hash = 16 MB`, or `8 MB` on 2 GB RAM devices) with zero external CDNs.
- **Verified 64-Square Board Colors**: Fixed square parity (`(fileCode + rank) % 2 === 0`) verified in both White-bottom and Black-bottom orientations, with smooth piece transitions, SVG best-move arrows, and GPU-composited evaluation bar.
- **Chess.com-Aligned Accuracy & 10 Categories**: Calibrated accuracy curve (`k = 0.0015`), rating-conditioned expected points (`scale(elo)`), legal `chess.js` Static Exchange Evaluation (SEE) for Brilliant sacrifices, Concrete Blunder Guard before Miss, and Elo-anchored Game Rating (100 to 3500, nearest 50).
- **3,870+ Opening Book Positions**: Compact EPD-keyed opening book (`data/openings-epd.json`, ~60 KB gzipped) compiled from CC0 `lichess-org/chess-openings` plus club mainline supplement.
- **IndexedDB Report Cache**: Stores full game reviews in IndexedDB (`crp_v1_db`) so saved history never hits the 5 MB `localStorage` crash limit.
- **Train and Grow Merge Ready**: Reads `tg_pending_review_pgn` with `?autoload=1`, supports `?embedded=1`, and keeps `"gameOver"` aliased to `game_end.mp3`.

## Quick Setup on GitHub Pages
1. Create a new public GitHub repository named `chess-review-pro`.
2. Upload `.github/workflows/unzip-chess-review-pro.yml` and `chess-review-pro-v1.zip` (or upload the extracted files directly).
3. In **Settings > Pages**, set Source to **Deploy from a branch** (`main`, `/ (root)`).
