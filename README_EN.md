<p align="right">
  <a href="README.md">简体中文</a> | <strong>English</strong>
</p>

# Bandu (伴读 · Read With Me)

> **An offline-first Apple-inspired private study & hardcover e-book reader with friend-written companion margin slips** — Turn dense philosophy, classics, or any EPUB into plain-spoken, double-layer annotated `.rwm` companion books, complete with a 3-detent walnut spine bookshelf, zero-clipping ASMR pull-out animation, 8-track stereo Web Audio soundscapes, 4-ink highlights & Markdown export, offline full-book search, and foldable dual-page spreads.

![Version](https://img.shields.io/badge/version-v1.5-183630)
![MIT License](https://img.shields.io/badge/license-MIT-2d6a4f)
![Platform](https://img.shields.io/badge/platform-Android%20%7C%20HarmonyOS%20%7C%20iOS%20%7C%20Web-3b6e5c)
![Offline First](https://img.shields.io/badge/offline-100%25%20local-c96f3b)
![Live Demo](https://img.shields.io/badge/demo-GitHub%20Pages-0f766e)

> 🚀 **Try It Instantly (Zero Install / iOS & iPadOS Offline PWA):**
> 👉 **[https://lyxia687.github.io/read-with-me/](https://lyxia687.github.io/read-with-me/)**
> *(Preloaded with 3 complete public-domain classics: Laozi's Tao Te Ching, Zhuangzi's Xiaoyaoyou, and Wang Guowei's Renjian Cihua. On iPhone/iPad Safari, tap **Share → Add to Home Screen** for a full-screen offline standalone app!)*

<p align="center">
  <img src="docs/previews/overview-v14.png" alt="Bandu Overview: 3-Detent Study, Personal Highlights & Dual-Layer Companion Slips, Night Reading" width="100%" />
</p>

---

## Live Interactive Walkthrough

<p align="center">
  <img src="docs/previews/bandu-v14-demo.gif" alt="Bandu Interactive Demo GIF" width="340" />
  <br/>
  <sub><b>Real capture: Mid Study → Full Walnut Bookshelf → ASMR 3D Book Pull-Out → Personal Highlights & AI Slips → Offline Full-Book Search</b></sub>
</p>

---

## Why Bandu?

When reading Nietzsche, classical texts, or dense translations, getting stuck rarely means missing vocabulary — it means missing **ironic subtext, historical targets, cross-chapter jargon, or awkward translations**. Traditional `[1][2]` academic footnotes kill immersion, and switching tabs to ask an LLM breaks reading flow.

Bandu decouples **desktop deep annotation (EPUB → `.rwm`)** from a **100% offline, zero-tracking, zero-API-key mobile & web hardcover reader**:

- **Zero Backend, Zero Cloud Tracking, Zero Runtime Bloat**: ~4.6 MB signed Android APK, full offline iOS/Web PWA, and native Capacitor iOS `.ipa`. Works permanently in airplane mode.
- **Tactile 3-Detent Walnut Bookshelf & ASMR Pull-Out**: Continuous vertical gesture switching between Mid Study, Full Walnut Bookshelf (real proportional spine thickness & ribbon bookmarks), and Book Dossier (reading progress, quiet duration stats, last-read quote).
- **Double-Layer Companion Slips (藏书夹笺)**: Zero `[1][2]` clutter in body prose. Tap a gently underlined phrase to unfold a crisp 2–4 sentence plain-spoken explanation (`layer1`), and expand historical trivia or backstory (`layer2`) on demand.
- **Co-Reading Studio**:
  - 4-ink personal highlights & margin notes (`Cinnabar / Amber / Jade / Ink`) that coexist non-destructively with AI slips;
  - 1-tap **Markdown export** (ready for Obsidian / Notion / Logseq);
  - **100% offline full-book search** (`Ctrl/Cmd+F`) across original text, AI slips, and personal notes;
  - **1-tap local JSON backup & restore** for progress, bookmarks, notes, reading stats, and preferences.
- **8-Track Stereo Procedural Soundscapes**: 100% offline Web Audio synthesis (`StereoPannerNode`) with 5 nature tracks + 3 ambient music tracks, Apple Control Center-style frosted sliders, 4 presets, sleep fade-out timer, and subtle paper foley.
- **Direct Plain `.epub` Support**: Import any standard unencrypted `.epub` directly into the reader offline, or upgrade it into an annotated `.rwm` using Bandu's zero-dependency local tools.
- **Foldable & Tablet Dual-Page Hardcover Spreads**: Built for Huawei Mate X5, iPad, and desktop wide screens with character-level anchor restoration across screen folds and font-size changes.

<p align="center">
  <img src="docs/previews/co-reading-v14.png" alt="Bandu Co-Reading Studio: 4-Ink Note Composer, Offline Search, Markdown Notes Export" width="100%" />
</p>

---

## Install & Run

### 1. Web / iOS / iPadOS (Recommended Zero-Friction PWA)
Open **[https://lyxia687.github.io/read-with-me/](https://lyxia687.github.io/read-with-me/)** in Safari, Chrome, or Edge.
- On **iPhone / iPad Safari**: tap **Share (↑) → Add to Home Screen** (`添加到主屏幕`). All assets, bundled serif typography, and 3 public-domain books are cached by the Service Worker for permanent offline reading without 7-day sideloading expirations.

### 2. Android / HarmonyOS Native APK
Download the latest signed `Bandu-v1.5-oss.apk` from **[GitHub Releases](https://github.com/Lyxia687/read-with-me/releases)**. Supports Android 10+ and HarmonyOS (including Huawei Mate X5 dual-page spreads and WeChat "Open With → 伴读" for `.rwm` and `.epub`).

### 3. iOS Native `.ipa` (Sideloading / Xcode)
Download `Bandu-v1.5-ios-unsigned.ipa` from **[GitHub Releases](https://github.com/Lyxia687/read-with-me/releases)** and sign/install via **TrollStore**, **AltStore**, **SideStore**, **Sideloadly**, or build directly from `app/ios/App/App.xcworkspace` in Xcode. Supports AirDrop, Files app, and WeChat "Open In → 伴读" for `.rwm` and `.epub`.

---

## Build Your Own `.rwm` Companion Book (Zero Python Dependencies)

### Option A: Visual Local Web Workshop (No CLI Needed!)
```bash
python -m tools.studio_web
```
Opens a clean local workshop at `http://127.0.0.1:8765`: drag-and-drop any `.epub`, pick a preset (DeepSeek / OpenAI / Kimi / Google Gemini / local Ollama), paste your own API key (kept strictly in local RAM), watch live progress, and download the verified `.rwm`.

### Option B: One-Command CLI (`tools/auto_annotate.py`)
```bash
# OpenAI-compatible (OpenAI, DeepSeek, Kimi, OpenRouter, Ollama)
export OPENAI_API_KEY="sk-..."
python -m tools.auto_annotate \
  --epub "path/to/book.epub" \
  --out "deliverables/my-book.rwm" \
  --provider openai \
  --base-url "https://api.deepseek.com/v1" \
  --model "deepseek-chat"

# Google Gemini REST API
export GEMINI_API_KEY="AIza..."
python -m tools.auto_annotate \
  --epub "path/to/book.epub" \
  --out "deliverables/my-book.rwm" \
  --provider gemini \
  --model "gemini-2.5-flash"
```
See [docs/COMMENTARY_GUIDE.md](docs/COMMENTARY_GUIDE.md) and [docs/NEW_BOOK_WORKFLOW.md](docs/NEW_BOOK_WORKFLOW.md) for the commentary style rubric and manual 3-step pipeline.

---

## Development & Tests

```bash
# Python toolchain, studio web, and public-domain RWM integrity tests
python -m pytest tools/tests -v

# Frontend TypeScript check, Vitest unit/integration suite, and production build
npm --prefix app ci
npx --prefix app tsc -p app/tsconfig.json --noEmit
npm --prefix app test -- --run
npm --prefix app run build
```

---

## License & Copyright

- Code and original companion commentary are licensed under the **[MIT License](LICENSE)**.
- See **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)** for font (Noto Serif SC, SIL OFL 1.1) and public-domain classical source text attributions. Please only process EPUBs you have lawful rights to read locally and never distribute copyrighted texts.
