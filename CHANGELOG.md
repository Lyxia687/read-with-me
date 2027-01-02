# Changelog

All notable changes to **伴读 (Read With Me)** are documented in this file.

## [v1.5] - 2027-01-02 — Cross-Platform & Open Launch Edition
- **iOS Dual Support**:
  - Added full offline **iOS / iPadOS PWA** (`manifest.webmanifest`, `apple-touch-icon`, Service Worker precaching the app shell, bundled serif font, and all 3 public-domain classics for airplane-mode reading via Safari "Add to Home Screen").
  - Added native **Capacitor 6 iOS Xcode project** (`app/ios/`) with Swift `RwmNativePlugin` (AirDrop / Files / WeChat `.rwm` & `.epub` open-in, status bar contrast sync, warm linen launch screen) and automated GitHub Actions `macos-15` workflow building `Bandu-v1.5-ios-unsigned.ipa`.
- **Live Interactive Web Demo (GitHub Pages)**: Auto-deploys `app/dist/` to `https://lyxia687.github.io/read-with-me/` for 1-click zero-install tryout across desktop and mobile.
- **Direct Plain `.epub` Import**: Zero-dependency in-app EPUB 2/3 parser (`app/src/lib/epubImport.ts`) lets anyone open standard `.epub` e-books offline right alongside `.rwm` companion books (plus Android & iOS system file associations).
- **100% Offline Backup & Restore**: One-tap export/import of a compact JSON backup covering all reading progress, dog-ear bookmarks, 4-ink highlights/notes, reading duration stats, and preferences (`app/src/lib/backupRestore.ts`).
- **Local Visual Book-Making Studio (`tools/studio_web.py`)**: Stdlib-only browser GUI (`127.0.0.1:8765`) for non-coders to drag-and-drop an EPUB, pick DeepSeek/OpenAI/Kimi/Gemini/Ollama, watch live progress, and download the built `.rwm`.
- **Open-Source Community & Polish**: Restored canonical MIT detection in `LICENSE` + `THIRD_PARTY_NOTICES.md`, added bilingual `README_EN.md`, `CONTRIBUTING.md`, Issue templates, GitHub Discussions, and a 1280×640 Social Preview banner.

## [v1.4] - 2026-12-31 — Co-Reading Studio & Classics Library
- Added 4-ink personal highlights & margin notes (`朱砂 / 琥珀 / 青玉 / 墨灰`), `NoteComposerModal`, `笔记` tab, and 1-tap Markdown export (clipboard + native Android Share).
- Added 100% offline full-book search (`SearchDrawer`, `Ctrl/Cmd+F`, Original / AI Slips / Notes filter pills).
- Added quiet reading-duration tracking displayed calmly in Book Dossier (with instant background/screen-lock flush).
- Added 2 new 100% public-domain preloaded classics: 庄子《逍遥游》 & 王国维《人间词话精选》 alongside 老子《道德经》.
- Added stereo spatial panning (`StereoPannerNode`) to the 8-track Web Audio soundscape engine.
- Added stdlib-only one-command automated book builder `tools/auto_annotate.py`.
- Upgraded IndexedDB losslessly from v1 to v2 (`user_notes`, `reading_stats`).

## [v1.3] - 2026-12-31 — Tactile Study & Offline Soundscape
- Introduced the 3-detent Apple-industrial walnut bookshelf (Mid / Full Shelf / Book Dossier) with zero-clipping leaning book spine geometry and 4-stage ASMR book pull-out & cover-open transition.
- Added 8-track 100% offline procedural Web Audio soundscapes (5 nature tracks + 3 ambient music tracks), 4 presets, sleep fade-out timer, and subtle paper foley.
- Separated free text selection copy (`复制` / `含解读`) from quote card creation (`书摘卡`).

## [v1.2] - 2026-12-31 — First Open-Source Release
- Open-sourced the Bandu offline reader + Python `extract_epub` / `build_rwm` pipeline under MIT with 100% public-domain 老子《道德经》 (81 chapters, 110 dual-layer companion slips) and `docs/COMMENTARY_GUIDE.md`.
