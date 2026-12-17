export { configure, getConfig, getLogger, DEFAULT_WATERMARK_TEXT, DEFAULT_ISSUE_REPORT_URL } from "./core/config.js";
export { createConsoleLogger, defaultLogger } from "./core/logger.js";
export { createGenerator } from "./core/builder.js";
export { QUALITY_PRESETS, SUPPORTED_QUALITIES, resolveQualityPreset, resolveScaledDimensions } from "./core/quality.js";
export { SUPPORTED_FORMATS, encodeCanvas } from "./core/output.js";
export { WATERMARK_POSITIONS, drawWatermark, resolveWatermarkConfig } from "./core/watermark.js";
export { NAMED_GRADIENTS, parsePaintSpec, resolveCanvasPaint, applyColorOpacity, deriveThemePalette, isDarkPaint } from "./core/paint.js";
export {
  loadMediaImage, isSafeRemoteUrl,
  drawDefaultPersonAvatar, drawDefaultGroupAvatar, createDefaultAvatarCanvas,
  drawCover, drawFittedImage, roundRectPath,
} from "./core/media.js";
export { renderBundledSvgCanvas, renderBundledQrCanvas } from "./core/svg.js";
export { CanvasValidationError, SUPPORTED_EMOJI_FAMILIES, runAllValidators } from "./core/validator.js";
export { OFFLINE_ERROR_MESSAGE, checkInternetConnection, assertInternetConnection, logOfflineNoticeOnce, resetOfflineNoticeState } from "./core/network.js";
export { buildMissingGlyphReport, reportMissingGlyph, resetReportedGlyphs } from "./core/reporter.js";
export { WAIFU_SFW_CATEGORIES, resolveWaifuCategory, detectImageType, downloadWaifuImage, fetchWaifuImage } from "./core/waifu.js";

export * from "./renderer/index.js";
export * from "./generators/index.js";
