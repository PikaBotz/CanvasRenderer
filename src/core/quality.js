import { getConfig } from "./config.js";

export const QUALITY_PRESETS = Object.freeze({
  "360":  Object.freeze({ key: "360p",  label: "360p",  longEdge: 640,  ramMB: 45,  maxPixels: 800_000 }),
  "480":  Object.freeze({ key: "480p",  label: "480p",  longEdge: 854,  ramMB: 65,  maxPixels: 1_500_000 }),
  "720":  Object.freeze({ key: "720p",  label: "720p",  longEdge: 1280, ramMB: 95,  maxPixels: 3_000_000 }),
  "1080": Object.freeze({ key: "1080p", label: "1080p", longEdge: 1920, ramMB: 140, maxPixels: 6_500_000 }),
  "1440": Object.freeze({ key: "2k",    label: "2K",    longEdge: 2560, ramMB: 200, maxPixels: 12_500_000 }),
  "2k":   Object.freeze({ key: "2k",    label: "2K",    longEdge: 2560, ramMB: 200, maxPixels: 12_500_000 }),
  "2160": Object.freeze({ key: "4k",    label: "4K",    longEdge: 3840, ramMB: 300, maxPixels: 28_000_000 }),
  "4k":   Object.freeze({ key: "4k",    label: "4K",    longEdge: 3840, ramMB: 300, maxPixels: 28_000_000 }),
  "4320": Object.freeze({ key: "8k",    label: "8K",    longEdge: 7680, ramMB: 480, maxPixels: 56_000_000 }),
  "8k":   Object.freeze({ key: "8k",    label: "8K",    longEdge: 7680, ramMB: 480, maxPixels: 56_000_000 }),
});

export const SUPPORTED_QUALITIES = Object.freeze(["360p", "480p", "720p", "1080p", "2k", "4k", "8k"]);

export function normalizeQualityKey(quality) {
  const raw = String(quality ?? getConfig().defaultQuality ?? "4k").trim().toLowerCase().replace(/p$/i, "");
  return QUALITY_PRESETS[raw] ? raw : null;
}

export function resolveQualityPreset(quality) {
  return QUALITY_PRESETS[normalizeQualityKey(quality) || "4k"];
}

export function resolveScaledDimensions(logicalW, logicalH, quality = "4k", { maxPixels } = {}) {
  const preset = resolveQualityPreset(quality);
  const longest = Math.max(1, logicalW, logicalH);
  let scale = preset.longEdge / longest;
  const pixelCap = Number.isFinite(Number(maxPixels))
    ? Number(maxPixels)
    : Math.min(preset.maxPixels, getConfig().maxPixels || preset.maxPixels);
  if (logicalW * scale * (logicalH * scale) > pixelCap) {
    scale = Math.sqrt(pixelCap / Math.max(1, logicalW * logicalH));
  }
  return {
    preset, scale,
    width: Math.max(16, Math.round(logicalW * scale)),
    height: Math.max(16, Math.round(logicalH * scale)),
    ramMB: preset.ramMB,
  };
}
