export { configure, getConfig, getLogger, DEFAULT_WATERMARK_TEXT } from "./core/config.js";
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

export * from "./renderer/index.js";
export * from "./generators/index.js";
