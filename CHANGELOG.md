# Changelog

All notable changes to **`@pikabotz/canvas-renderer`** are documented in this file.

---

## 🚀 Release `v1.0.2`

### ✨ Highlights
* **Auto Waifu Image Mode for `loliLicense`:** Passing `loli: "auto"` (or `character: "auto"` / `photo: "auto"`, with optional `waifuCategory`) checks internet connectivity first and silently fetches high-res SFW anime artwork across 4 zero-API-key providers (`nekos.best`, `waifu.best`, `nekosia.cat`, `nekosapi`) with automatic failover.
* **Shared Online Connectivity Service (`src/core/network.js`):** Added reusable `checkInternetConnection()`, `assertInternetConnection()`, and `logOfflineNoticeOnce()` helpers backed by fast DNS lookup (`google.com`) with `AbortController` timeout protection. Online-only modes throw `"Internet connection is needed for online mode."` (`ERR_OFFLINE`) when offline, while optional background tasks log a single non-throwing warning.
* **Shared Auto Waifu Fetcher (`src/core/waifu.js`):** Exported `fetchWaifuImage()`, `downloadWaifuImage()`, `resolveWaifuCategory()`, `detectImageType()`, and `WAIFU_SFW_CATEGORIES` with SSRF URL checks, binary magic-byte validation, and zero extra dependencies (no `sharp` required).
* **Automatic GNU Unifont Catch-All Fallback:** Added on-demand GNU Unifont (`Unifont-BMP.otf` + `Unifont-Upper.otf`) as a lowest-priority catch-all behind `SF-Pro` and Noto so obscure Unicode blocks render automatically instead of degrading to replacement glyphs.
* **Automatic Privacy-Safe Missing-Glyph Reporter (`src/core/reporter.js`):** Added `reportMissingGlyph()`, `buildMissingGlyphReport()`, and `DEFAULT_ISSUE_REPORT_URL` (`https://webx-pika.vercel.app/api/issues`) with per-process codepoint deduplication, online checks, and `type: "package"` metadata (never sends raw user messages). Customizable or opt-out via `configure({ issueReportUrl: null })` or `CANVAS_RENDERER_ISSUE_REPORT_URL=off`.

### 🐛 Bug Fixes
* **Mixed-Font Combining Grapheme Clusters (`UnicodeFontResolver` & `UnicodeRenderer`):** Fixed combining clusters spanning multiple fonts (such as `▄︻̷̿┻̿═━一`, where `U+FE3B` `︻` and combining marks `U+0337`/`U+033F` live in different fonts) by resolving codepoints independently and passing a comma-separated CSS font fallback stack to Skia instead of turning the entire cluster into `` (`U+FFFD`), while preserving the base glyph if an overlay mark is missing.
* **CJK Compatibility Forms Auto-Loading (`ensure-fonts.js`):** Expanded `NotoSansSC` codepoint ranges to include `0x3100–0x33FF` and `0xFE10–0xFE6F` so characters like `U+FE3B` (`︻`) trigger on-demand `NotoSansSC-Regular.otf` loading on first encounter.
* **Offline-Safe On-Demand Font Loading (`ensure-fonts.js`):** Guarded `SF-Pro`, Noto, Rank-Up HUD, and Unifont downloads with `checkInternetConnection()` so offline hosts log a single rate-limited terminal warning instead of failing loudly or spamming logs.

### 📖 Documentation & Showcase
* **Complete 2-Column Showcase Grids (`README.md`):** Added the missing 2-column preview grids for both **Bot Card** (`bot-card.webp` & `bot-card-detailed.webp`) and **Connected Banner** (`connected.webp` & `connected-detailed.webp`) so all 23 showcase images in `docs/examples/` are displayed.
* **Avatar & Fallback Pipeline Guide (`README.md`):** Added Technical Reference §3 explaining `avatar` vs `avatarType` precedence, silent fallback behavior when media is omitted or fails to load, and a per-generator image/fallback table, plus updated `imessage`, `quotely`, `botCard`, `levelUp`, and `rankUp` examples.
* **Online Services Reference & Cleanup (`README.md`):** Documented `/network`, `/waifu`, and `/reporter` subpath APIs, aligned Quick/Detailed headings, removed duplicate dividers and stale comments, and synced `types/index.d.ts` and `tests/run-all.js`.

### 📦 Install / Update
```bash
npm install @pikabotz/canvas-renderer@latest
```

---

## 🚀 Release `v1.0.1`

### ✨ Highlights
* **1080p Showcase Gallery:** Added 1080p WebP preview grids in `README.md` covering all 11 generators (`quotely`, `imessage`, `loliLicense`, `disneyLogo`, `multiStroke`, `connected`, `botCard`, `greeting`, `uptime`, `levelUp`, and `rankUp`), including 2×2 Default vs. Custom comparisons.
* **Automated npm Releases:** Migrated `.github/workflows/publish.yml` to tokenless GitHub Actions OIDC Trusted Publishing with provenance.

### 🐛 Bug Fixes
* **`rankUp`:** Fixed a temporal dead zone (`ReferenceError: Cannot access 'rpX' before initialization`) in `rankUp.v1.js`.
* **`connected`:** Fixed background stroke text (`bgText`) alignment and sizing so it renders left-to-right at full vertical height with safe italic overhang margins.
* **`disneyLogo`:** Fixed CSS linear-gradient angle conversion in `src/core/paint.js` so `180°` renders straight top-to-bottom (dark top → bright bottom).
* **`UnicodeRenderer`:** Preserved exact `0` descender metrics for all-caps glyphs instead of applying a fallback descender offset, improving `baseline: "middle"` vertical centering across all generators.
* **Packaging & CI:** Normalized `package.json` (`bin` and `repository.url`) via `npm pkg fix` and updated CI workflow configuration.

---

## 🚀 Release `v1.0.0`

### ✨ Highlights
* Initial public release with 11 production canvas generators across `cards`, `logos`, `chat`, and `fun` categories, unified `UnicodeRenderer` + multi-family Emoji rendering, `360p`–`8K` scaling, PNG/JPEG/WebP output, fluent builder chaining, TypeScript declarations, and built-in `canvas-renderer` CLI.
