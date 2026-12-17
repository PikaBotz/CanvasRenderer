import path from "node:path";
import { BUNDLED_FONTS_DIR, DEFAULT_CACHE_DIR, DEFAULT_EMOJI_CACHE_DIR, DEFAULT_FONTS_CACHE_DIR } from "./paths.js";
import { createConsoleLogger, defaultLogger } from "./logger.js";

const CONFIG_SYMBOL = Symbol.for("pikabotz.canvas-renderer.config.v1");
export const DEFAULT_WATERMARK_TEXT = "@pikabotz/CanvasRenderer";
export const DEFAULT_ISSUE_REPORT_URL = "https://webx-pika.vercel.app/api/issues";

function resolveDefaultIssueReportUrl() {
  const raw = process.env.CANVAS_RENDERER_ISSUE_REPORT_URL;
  if (raw === undefined) return DEFAULT_ISSUE_REPORT_URL;
  const trimmed = String(raw).trim();
  if (!trimmed || /^(?:false|off|0|null|none)$/i.test(trimmed)) return null;
  return trimmed;
}

function createInitialState() {
  let activeTasks = 0;
  const maxConcurrent = Math.max(1, Number(process.env.CANVAS_RENDERER_CONCURRENCY || 2));
  const queue = [];

  const defaultRunTask = (_meta, fn) =>
    new Promise((resolve, reject) => {
      const exec = async () => {
        activeTasks++;
        try { resolve(await fn()); }
        catch (err) { reject(err); }
        finally {
          activeTasks--;
          const next = queue.shift();
          if (next) next();
        }
      };
      if (activeTasks < maxConcurrent) exec();
      else queue.push(exec);
    });

  return {
    fontsDir: DEFAULT_FONTS_CACHE_DIR,
    bundledFontsDir: BUNDLED_FONTS_DIR,
    cacheDir: DEFAULT_CACHE_DIR,
    emojiCacheDir: DEFAULT_EMOJI_CACHE_DIR,
    localEmojiDir: null,
    defaultQuality: "4k",
    defaultFormat: "png",
    defaultEncodeQuality: 92,
    defaultEmojiFamily: "apple",
    emojiFallbackOrder: ["twemoji", "openmoji", "noto"],
    maxPixels: 56_000_000,
    maxRemoteImageBytes: 16 * 1024 * 1024,
    allowLocalFiles: true,
    watermark: {
      enabled: true,
      text: DEFAULT_WATERMARK_TEXT,
      position: "bottom-right",
      offsetX: 0,
      offsetY: 0,
      marginX: 36,
      marginY: 28,
      opacity: 0.55,
      font: "SF-Pro",
      fontSize: null,
      weight: 500,
      italic: false,
      color: "#ffffff",
      shadow: true,
    },
    onlineCheckHost: "google.com",
    onlineCheckTimeoutMs: 2500,
    onlineCheck: null,
    enableUnifontFallback: true,
    issueReportUrl: resolveDefaultIssueReportUrl(),
    issueReportHeaders: null,
    issueReportTimeoutMs: 5000,
    onMissingGlyph: null,
    logger: defaultLogger,
    runTask: defaultRunTask,
    onEmojiAlert: null,
  };
}

if (!globalThis[CONFIG_SYMBOL]) globalThis[CONFIG_SYMBOL] = createInitialState();

export function getConfig() { return globalThis[CONFIG_SYMBOL]; }
export function getLogger() { return getConfig().logger || defaultLogger; }

export function configure(options = {}) {
  if (!options || typeof options !== "object") return getConfig();
  const cfg = getConfig();

  if (typeof options.cacheDir === "string" && options.cacheDir.trim()) {
    cfg.cacheDir = path.resolve(options.cacheDir.trim());
    if (!options.fontsDir) cfg.fontsDir = path.join(cfg.cacheDir, "fonts");
    if (!options.emojiCacheDir) cfg.emojiCacheDir = path.join(cfg.cacheDir, "emoji");
  }
  if (typeof options.fontsDir === "string" && options.fontsDir.trim()) cfg.fontsDir = path.resolve(options.fontsDir.trim());
  if (typeof options.emojiCacheDir === "string" && options.emojiCacheDir.trim()) cfg.emojiCacheDir = path.resolve(options.emojiCacheDir.trim());
  if (options.localEmojiDir !== undefined) cfg.localEmojiDir = options.localEmojiDir ? path.resolve(String(options.localEmojiDir)) : null;
  if (typeof options.defaultQuality === "string") cfg.defaultQuality = options.defaultQuality;
  if (typeof options.defaultFormat === "string") cfg.defaultFormat = options.defaultFormat;
  if (Number.isFinite(Number(options.defaultEncodeQuality))) cfg.defaultEncodeQuality = Math.max(1, Math.min(100, Number(options.defaultEncodeQuality)));
  if (typeof options.defaultEmojiFamily === "string") cfg.defaultEmojiFamily = options.defaultEmojiFamily;
  if (Array.isArray(options.emojiFallbackOrder)) cfg.emojiFallbackOrder = [...options.emojiFallbackOrder];
  if (Number.isFinite(Number(options.maxPixels)) && Number(options.maxPixels) > 0) cfg.maxPixels = Number(options.maxPixels);
  if (Number.isFinite(Number(options.maxRemoteImageBytes)) && Number(options.maxRemoteImageBytes) > 0) cfg.maxRemoteImageBytes = Number(options.maxRemoteImageBytes);
  if (typeof options.allowLocalFiles === "boolean") cfg.allowLocalFiles = options.allowLocalFiles;
  if (typeof options.runTask === "function") cfg.runTask = options.runTask;
  if (typeof options.onEmojiAlert === "function" || options.onEmojiAlert === null) cfg.onEmojiAlert = options.onEmojiAlert;

  if (options.logLevel) {
    if (typeof cfg.logger?.setLevel === "function") cfg.logger.setLevel(options.logLevel);
    else cfg.logger = createConsoleLogger({ level: options.logLevel });
  }
  if (options.logger) {
    if (typeof options.logger === "string") cfg.logger = createConsoleLogger({ level: options.logger });
    else if (typeof options.logger === "object") {
      cfg.logger = {
        error: (...a) => options.logger.error?.(...a),
        warn: (...a) => options.logger.warn?.(...a),
        info: (...a) => options.logger.info?.(...a),
        success: (...a) => (options.logger.success || options.logger.info)?.(...a),
        debug: (...a) => (options.logger.debug || options.logger.info)?.(...a),
      };
    }
  }
  if (options.watermark !== undefined) {
    if (options.watermark === false) cfg.watermark = { ...cfg.watermark, enabled: false };
    else if (options.watermark === true) cfg.watermark = { ...cfg.watermark, enabled: true };
    else if (typeof options.watermark === "string") cfg.watermark = { ...cfg.watermark, enabled: true, text: options.watermark };
    else if (typeof options.watermark === "object" && options.watermark !== null) cfg.watermark = { ...cfg.watermark, ...options.watermark };
  }
  if (typeof options.onlineCheckHost === "string" && options.onlineCheckHost.trim()) cfg.onlineCheckHost = options.onlineCheckHost.trim();
  if (Number.isFinite(Number(options.onlineCheckTimeoutMs)) && Number(options.onlineCheckTimeoutMs) > 0) cfg.onlineCheckTimeoutMs = Number(options.onlineCheckTimeoutMs);
  if (typeof options.onlineCheck === "function" || options.onlineCheck === null) cfg.onlineCheck = options.onlineCheck;
  if (typeof options.enableUnifontFallback === "boolean") cfg.enableUnifontFallback = options.enableUnifontFallback;
  if (options.issueReportUrl === null || options.issueReportUrl === false || options.issueReportUrl === "") cfg.issueReportUrl = null;
  else if (typeof options.issueReportUrl === "string" && options.issueReportUrl.trim()) cfg.issueReportUrl = options.issueReportUrl.trim();
  if (options.issueReportHeaders === null) cfg.issueReportHeaders = null;
  else if (options.issueReportHeaders && typeof options.issueReportHeaders === "object" && !Array.isArray(options.issueReportHeaders)) {
    cfg.issueReportHeaders = { ...options.issueReportHeaders };
  }
  if (Number.isFinite(Number(options.issueReportTimeoutMs)) && Number(options.issueReportTimeoutMs) > 0) {
    cfg.issueReportTimeoutMs = Math.max(500, Math.min(30_000, Number(options.issueReportTimeoutMs)));
  }
  if (typeof options.onMissingGlyph === "function" || options.onMissingGlyph === null) cfg.onMissingGlyph = options.onMissingGlyph;
  return cfg;
}

export async function runCanvasTask(meta, fn) { return getConfig().runTask(meta, fn); }
