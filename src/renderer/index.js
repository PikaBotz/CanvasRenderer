import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { GlobalFonts } from "@napi-rs/canvas";
import { getConfig, getLogger } from "../core/config.js";
import { BUNDLED_FONTS_DIR } from "../core/paths.js";
import { UnicodeFontResolver } from "./font-resolver.js";
import { EmojiRenderer } from "./emoji-renderer.js";
import { reportMissingGlyph } from "../core/reporter.js";
import {
  ensureRendererFonts, ensureAppleFont, ensureFontsForCodePoints, ensureFontForCodePoint,
  ensureUnifontForCodePoint, ensureRankUpFonts, resolveScriptFontForCodePoint,
  resolveFallbackFontForCodePoint, getSfProFontPath, RANKUP_FONT_FAMILIES,
} from "./fonts/ensure-fonts.js";

const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const RENDERER_STATE_SYMBOL = Symbol.for("pikabotz.canvas-renderer.rendererState.v1");

if (!globalThis[RENDERER_STATE_SYMBOL]) {
  globalThis[RENDERER_STATE_SYMBOL] = {
    fontResolver: null, emojiByKey: new Map(), renderersByKey: new Map(),
    fontsReady: false, appleReady: false, bundledRegistered: false, customRegistered: new Set(),
  };
}

export const BUNDLED_FONT_ALIASES = Object.freeze({
  default: "SF-Pro", "sf-pro": "SF-Pro", sfpro: "SF-Pro", apple: "SF-Pro", sans: "SF-Pro",
  archivo: "ArchivoBlack-Regular", archivoblack: "ArchivoBlack-Regular", bold: "ArchivoBlack-Regular",
  brush: "Break Brush", breakbrush: "Break Brush",
  squid: "Game Of Squids", gameofsquids: "Game Of Squids",
  ocr: "OCR-A", ocra: "OCR-A", mono: "OCR-A",
  sonic: "Sonic Cut Thru Heavy Regular",
  disney: "waltograph42", waltograph: "waltograph42",
});

const BUNDLED_FONT_FILES = [
  ["ArchivoBlack-Regular.ttf", "ArchivoBlack-Regular"],
  ["Break Brush.ttf", "Break Brush"],
  ["Game Of Squids.otf", "Game Of Squids"],
  ["OCR-A.ttf", "OCR-A"],
  ["Sonic Cut Thru Heavy Regular.otf", "Sonic Cut Thru Heavy Regular"],
  ["waltograph42.otf", "waltograph42"],
];

export function ensureBundledFontsRegistered() {
  const st = globalThis[RENDERER_STATE_SYMBOL];
  if (st.bundledRegistered) return;
  st.bundledRegistered = true;
  for (const [file, family] of BUNDLED_FONT_FILES) {
    const abs = path.join(BUNDLED_FONTS_DIR, file);
    if (fs.existsSync(abs)) { try { GlobalFonts.registerFromPath(abs, family); } catch {} }
  }
}

export function resolveFontFamily(input, fallback = "SF-Pro") {
  const raw = String(input || "").trim();
  if (!raw) return fallback;
  const low = raw.toLowerCase();
  const compact = low.replace(/[\s_]+/g, "");
  return BUNDLED_FONT_ALIASES[low] || BUNDLED_FONT_ALIASES[compact] || raw;
}

export async function registerCustomFont(source, family) {
  const cleanFamily = String(family || "").trim();
  if (!cleanFamily || !source) return false;
  const st = globalThis[RENDERER_STATE_SYMBOL];
  let filePath = null;
  if (typeof source === "string" && fs.existsSync(source)) filePath = path.resolve(source);
  else if (Buffer.isBuffer(source) || source instanceof Uint8Array) {
    const buf = Buffer.isBuffer(source) ? source : Buffer.from(source);
    const hash = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 14);
    const dir = path.join(getConfig().fontsDir, "custom");
    await fsp.mkdir(dir, { recursive: true });
    filePath = path.join(dir, `${cleanFamily.replace(/[^a-z0-9_-]/gi, "_")}-${hash}.ttf`);
    if (!fs.existsSync(filePath)) await fsp.writeFile(filePath, buf);
  }
  if (!filePath) { getLogger().warn(`Could not register custom font "${cleanFamily}": invalid path or buffer.`, { label: "[FONTS]" }); return false; }
  const key = `${cleanFamily}::${filePath}`;
  if (st.customRegistered.has(key)) return true;
  try {
    GlobalFonts.registerFromPath(filePath, cleanFamily);
    if (st.fontResolver) st.fontResolver.addFontFile(filePath);
    st.customRegistered.add(key);
    return true;
  } catch (err) {
    getLogger().warn(`Failed registering custom font "${cleanFamily}": ${err?.message || err}`, { label: "[FONTS]" });
    return false;
  }
}

export class UnicodeRenderer {
  constructor(options = {}) {
    this.fontResolver = options.fontResolver || new UnicodeFontResolver(options);
    this.emoji = options.emoji === false ? null : (options.emojiRenderer || new EmojiRenderer(options));
    this.registered = new Set();
  }
  _registerFont(resolved) {
    if (!resolved) return;
    const list = Array.isArray(resolved.fonts) && resolved.fonts.length > 0
      ? resolved.fonts
      : (resolved.file ? [{ file: resolved.file, family: resolved.family }] : []);
    for (const entry of list) {
      if (!entry?.file || this.registered.has(entry.file)) continue;
      try { if (GlobalFonts.registerFromPath(entry.file, entry.family) !== false) this.registered.add(entry.file); } catch {}
    }
  }
  _buildFontString(resolved, { size, weight, italic }) {
    const fams = Array.isArray(resolved?.families) && resolved.families.length > 0
      ? resolved.families
      : [resolved?.family || "Noto Sans"];
    const unique = [...new Set(fams.filter(Boolean))];
    const stack = unique.map((f) => `"${String(f).replace(/"/g, '\"')}"`).join(", ");
    return `${italic ? "italic " : ""}${weight} ${size}px ${stack}`;
  }
  segment(text) { return [...GRAPHEME_SEGMENTER.segment(String(text ?? ""))].map((x) => x.segment); }
  async _buildRuns(ctx, text, options = {}) {
    const size = Number(options.fontSize || 40), weight = options.weight || 400, italic = Boolean(options.italic), primaryFamily = options.primaryFamily;
    const emojiMode = options.emoji === "skip" ? "skip" : options.emoji === false ? "off" : "draw";
    const useEmoji = emojiMode !== "off" && Boolean(this.emoji);
    const runs = [];
    const flushTextRun = (pending) => {
      if (!pending) return;
      ctx.font = pending.font;
      const metrics = ctx.measureText(pending.renderText);
      const measuredAscent = Number.isFinite(metrics.actualBoundingBoxAscent) && metrics.actualBoundingBoxAscent > 0
        ? metrics.actualBoundingBoxAscent
        : size * 0.78;
      const measuredDescent = Number.isFinite(metrics.actualBoundingBoxDescent)
        ? Math.max(0, metrics.actualBoundingBoxDescent)
        : size * 0.18;
      runs.push({
        kind: "text", text: pending.text, renderText: pending.renderText, font: pending.font, resolved: pending.resolved,
        width: metrics.width, ascent: measuredAscent, descent: measuredDescent,
      });
    };
    let pending = null;
    for (const grapheme of this.segment(text)) {
      if (useEmoji && this.emoji.isEmoji(grapheme)) {
        if (emojiMode === "skip") {
          flushTextRun(pending); pending = null;
          runs.push({ kind: "emoji-skip", text: grapheme, width: size * 1.15, ascent: size * 0.88, descent: size * 0.12 });
          continue;
        }
        const image = await this.emoji.load(grapheme);
        if (image) {
          flushTextRun(pending); pending = null;
          runs.push({ kind: "emoji", text: grapheme, image, width: size * 1.15, ascent: size * 0.88, descent: size * 0.12 });
          continue;
        }
      }
      let resolved = this.fontResolver.resolveGrapheme(grapheme, { weight, italic, primaryFamily });
      if (!resolved.complete && options.autoDownloadScriptFonts !== false && typeof this.fontResolver.addFontFile === "function") {
        const missingCps = Array.isArray(resolved.missingCodePoints) && resolved.missingCodePoints.length > 0
          ? resolved.missingCodePoints
          : (resolved.codePoints || [...grapheme].map((ch) => ch.codePointAt(0)));

        // Stage 1: Try official Noto script fonts for missing codepoints
        const loadedNoto = await ensureFontsForCodePoints(missingCps, { allowUnifont: false });
        if (loadedNoto.length > 0) {
          let indexedAny = false;
          for (const lf of loadedNoto) { if (this.fontResolver.addFontFile(lf.file)) indexedAny = true; }
          if (indexedAny) resolved = this.fontResolver.resolveGrapheme(grapheme, { weight, italic, primaryFamily });
        }

        // Stage 2: If still missing any glyph, automatically fall back to GNU Unifont catch-all
        if (!resolved.complete) {
          const stillMissing = Array.isArray(resolved.missingCodePoints) && resolved.missingCodePoints.length > 0
            ? resolved.missingCodePoints
            : missingCps;
          const loadedUnifont = await ensureFontsForCodePoints(stillMissing, { allowUnifont: true, forceUnifont: true });
          if (loadedUnifont.length > 0) {
            let indexedAny = false;
            for (const lf of loadedUnifont) { if (this.fontResolver.addFontFile(lf.file)) indexedAny = true; }
            if (indexedAny) resolved = this.fontResolver.resolveGrapheme(grapheme, { weight, italic, primaryFamily });
          }
        }
      }

      if (!resolved.complete && options.reportMissingGlyphs !== false) {
        const missingCps = Array.isArray(resolved.missingCodePoints) && resolved.missingCodePoints.length > 0
          ? resolved.missingCodePoints
          : (resolved.codePoints || [...grapheme].map((ch) => ch.codePointAt(0)));
        reportMissingGlyph({
          grapheme,
          missingCodePoints: missingCps,
          clusterCodePoints: resolved.codePoints || [...grapheme].map((ch) => ch.codePointAt(0)),
          primaryFamily: primaryFamily || this.fontResolver.primaryFamily,
          resolvedFamilies: resolved.families || (resolved.family ? [resolved.family] : []),
        }).catch(() => {});
      }

      this._registerFont(resolved);
      const font = this._buildFontString(resolved, { size, weight, italic });
      let renderChar = grapheme;
      if (!resolved.complete) {
        const cps = resolved.codePoints || [...grapheme].map((ch) => ch.codePointAt(0));
        const missingSet = new Set(resolved.missingCodePoints || cps);
        // If the base glyph IS supported and only a combining mark is missing, keep supported codepoints instead of turning the whole grapheme into ``
        if (cps.length > 1 && !missingSet.has(cps[0])) {
          renderChar = cps.filter((cp) => !missingSet.has(cp)).map((cp) => String.fromCodePoint(cp)).join("");
        } else {
          renderChar = "\uFFFD";
        }
      }
      if (pending && pending.font === font) { pending.text += grapheme; pending.renderText += renderChar; }
      else { flushTextRun(pending); pending = { text: grapheme, renderText: renderChar, font, resolved }; }
    }
    flushTextRun(pending);
    let width = 0, maxAscent = 0, maxDescent = 0;
    for (const run of runs) { width += run.width; if (run.ascent > maxAscent) maxAscent = run.ascent; if (run.descent > maxDescent) maxDescent = run.descent; }
    return { width, ascent: maxAscent || size * 0.78, descent: runs.length > 0 ? maxDescent : size * 0.18, runs };
  }
  async measure(ctx, text, options = {}) { return this._buildRuns(ctx, text, options); }
  async truncate(ctx, text, maxWidth, options = {}) {
    const str = String(text ?? "");
    if (!Number.isFinite(maxWidth) || maxWidth <= 0) return str;
    if ((await this._buildRuns(ctx, str, options)).width <= maxWidth) return str;
    const suffix = typeof options.ellipsis === "string" ? options.ellipsis : "…";
    const budget = Math.max(0, maxWidth - (await this._buildRuns(ctx, suffix, options)).width);
    const graphemes = this.segment(str);
    let low = 0, high = graphemes.length;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if ((await this._buildRuns(ctx, graphemes.slice(0, mid).join(""), options)).width <= budget) low = mid;
      else high = mid - 1;
    }
    return graphemes.slice(0, low).join("").trimEnd() + suffix;
  }
  async drawText(ctx, text, options = {}) {
    const size = Number(options.fontSize || 40), fillStyle = options.fillStyle || "#fff", shouldFill = options.fill !== false;
    const strokeStyle = options.strokeStyle || null, lineWidth = options.lineWidth, align = options.align || "left", baseline = options.baseline || "alphabetic";
    let targetText = String(text ?? "");
    if (Number.isFinite(options.maxWidth) && options.maxWidth > 0 && options.ellipsis !== false) {
      targetText = await this.truncate(ctx, targetText, options.maxWidth, options);
    }
    const layout = await this._buildRuns(ctx, targetText, options);
    let x = Number(options.x || 0);
    if (align === "center") x -= layout.width / 2;
    else if (align === "right") x -= layout.width;
    let y = Number(options.y || 0);
    if (baseline === "middle") y += (layout.ascent - layout.descent) / 2;
    else if (baseline === "top") y += layout.ascent;
    else if (baseline === "bottom") y -= layout.descent;
    const startX = x, drawnRuns = [];
    ctx.save(); ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    for (const run of layout.runs) {
      if (run.kind === "emoji-skip") { drawnRuns.push({ text: run.text, kind: "emoji-skip", x, width: run.width }); x += run.width; continue; }
      if (run.kind === "emoji") {
        ctx.drawImage(run.image, x, y - size + size * 0.12, run.width, run.width);
        drawnRuns.push({ text: run.text, kind: "emoji", x, width: run.width });
        x += run.width; continue;
      }
      ctx.font = run.font;
      if (strokeStyle) { ctx.strokeStyle = strokeStyle; if (lineWidth != null) ctx.lineWidth = lineWidth; ctx.strokeText(run.renderText, x, y); }
      if (shouldFill) { ctx.fillStyle = fillStyle; ctx.fillText(run.renderText, x, y); }
      drawnRuns.push({ text: run.text, kind: "text", x, width: run.width, resolved: run.resolved, font: run.font });
      x += run.width;
    }
    ctx.restore();
    return { x: startX, endX: x, width: layout.width, ascent: layout.ascent, descent: layout.descent, runs: drawnRuns };
  }
  inspect(text, requested = {}) { return this.fontResolver.inspect(text, requested); }
}

export function getSharedEmojiRenderer({ emojiFamily, emojiFallbackOrder, localEmojiDir } = {}) {
  const cfg = getConfig(), st = globalThis[RENDERER_STATE_SYMBOL];
  const fam = String(emojiFamily ?? cfg.defaultEmojiFamily ?? "apple").trim().toLowerCase();
  if (fam === "off" || fam === "none") return null;
  const fallbacks = Array.isArray(emojiFallbackOrder) ? emojiFallbackOrder : cfg.emojiFallbackOrder || ["twemoji", "openmoji", "noto"];
  const localDir = localEmojiDir || cfg.localEmojiDir || null;
  const key = `${fam}|${fallbacks.join(",")}|${localDir || ""}`;
  if (!st.emojiByKey.has(key)) {
    st.emojiByKey.set(key, new EmojiRenderer({ brand: fam === "local" ? "local" : fam, emojiFallbackProviders: fallbacks.filter((f) => f !== fam), ...(localDir ? { localDir } : {}) }));
  }
  return st.emojiByKey.get(key);
}

export async function getSharedRenderer({ ensureFonts = true, ensureApple = true, emojiFamily, emojiFallbackOrder, localEmojiDir } = {}) {
  ensureBundledFontsRegistered();
  const st = globalThis[RENDERER_STATE_SYMBOL];
  let needsRefresh = false;
  const sfPath = getSfProFontPath();
  if (ensureApple && !st.appleReady) {
    const hadBefore = fs.existsSync(sfPath);
    if (await ensureAppleFont().catch(() => null)) { st.appleReady = true; if (!hadBefore) needsRefresh = true; }
  }
  if (ensureFonts && !st.fontsReady) { await ensureRendererFonts().catch(() => {}); st.fontsReady = true; needsRefresh = true; }
  if (!st.fontResolver) st.fontResolver = new UnicodeFontResolver({ primaryFamily: fs.existsSync(sfPath) ? "SF-Pro" : "Noto Sans" });
  else if (needsRefresh) { if (fs.existsSync(sfPath)) st.fontResolver.primaryFamily = "SF-Pro"; st.fontResolver.refresh(); }
  const cfg = getConfig();
  const fam = String(emojiFamily ?? cfg.defaultEmojiFamily ?? "apple").trim().toLowerCase();
  const fallbacks = Array.isArray(emojiFallbackOrder) ? emojiFallbackOrder : cfg.emojiFallbackOrder || [];
  const localDir = localEmojiDir || cfg.localEmojiDir || "";
  const rKey = `${fam}|${fallbacks.join(",")}|${localDir}`;
  if (!st.renderersByKey.has(rKey)) {
    const emojiRenderer = getSharedEmojiRenderer({ emojiFamily: fam, emojiFallbackOrder: fallbacks, localEmojiDir });
    st.renderersByKey.set(rKey, new UnicodeRenderer({ fontResolver: st.fontResolver, emoji: fam !== "off" && fam !== "none", emojiRenderer }));
  }
  return st.renderersByKey.get(rKey);
}

export { UnicodeFontResolver, EmojiRenderer, ensureRendererFonts, ensureAppleFont, ensureFontsForCodePoints, ensureFontForCodePoint, ensureUnifontForCodePoint, ensureRankUpFonts, resolveScriptFontForCodePoint, resolveFallbackFontForCodePoint, getSfProFontPath, RANKUP_FONT_FAMILIES };
