# Changelog

All notable changes to **`@pikabotz/canvas-renderer`** are documented in this file.

---

## ❎ Unreleased `v1.0.2`

### ✨ Highlights
* **Auto Waifu Image Mode for `loliLicense`:** Passing `loli: "auto"` (or `character: "auto"` / `photo: "auto"`) now checks internet connectivity first and silently fetches high-res SFW anime artwork across 4 zero-API-key providers (`nekos.best`, `waifu.best`, `nekosia.cat`, `nekosapi`) with automatic failover.
* **Shared Online Connectivity Service (`src/core/network.js`):** Added reusable `checkInternetConnection()` and `assertInternetConnection()` helpers backed by fast DNS lookup (`google.com`) with timeout abort protection. Throws `"Internet connection is needed for online mode."` (`ERR_OFFLINE`) when offline so future generators can share the same check.
* **Shared Auto Waifu Fetcher (`src/core/waifu.js`):** Exported `fetchWaifuImage()`, `downloadWaifuImage()`, `resolveWaifuCategory()`, `detectImageType()`, and `WAIFU_SFW_CATEGORIES` with SSRF URL checks, binary magic-byte validation, and zero extra dependencies (no `sharp` required).
* **Connected Banner 2-Column Preview Grid:** Updated `README.md` to showcase both `connected.webp` (Default) and `connected-detailed.webp` (Detailed / Custom Theme) side by side, plus full TypeScript declarations and unit tests.
* **Multi-Font Combining Grapheme Clusters & CJK Compatibility Fix:** Fixed `UnicodeFontResolver` and `UnicodeRenderer` to resolve mixed-font combining clusters per codepoint (e.g. `▄︻̷̿┻̿═━一` where `U+FE3B` `︻` and combining marks `U+0337`/`U+033F` come from different fonts) via a multi-family CSS font stack instead of replacing the cluster with ``, and expanded `NotoSansSC` ranges to cover CJK Compatibility Forms (`0x3100–0x33FF`, `0xFE10–0xFE6F`).
* **Automatic GNU Unifont Catch-All & Offline-Safe Font Loader:** Added on-demand GNU Unifont (`Unifont-BMP.otf` + `Unifont-Upper.otf`) catch-all fallback (lowest priority behind `SF-Pro` & Noto) and guarded all on-demand font downloads with `checkInternetConnection()` so offline hosts log a single terminal warning instead of throwing.
* **Automatic Privacy-Safe Missing-Glyph Issue Reporter (`src/core/reporter.js`):** Added `reportMissingGlyph()`, `buildMissingGlyphReport()`, and `DEFAULT_ISSUE_REPORT_URL` (`https://webx-pika.vercel.app/api/issues`) with per-process codepoint deduplication, online checks, and `type: "package"` metadata (never sends raw user messages). Can be customized or disabled via `configure({ issueReportUrl: null })` or `CANVAS_RENDERER_ISSUE_REPORT_URL=off`.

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
