import { DEFAULT_WATERMARK_TEXT, getConfig } from "./config.js";
import { parsePaintSpec, resolveCanvasPaint } from "./paint.js";

export const WATERMARK_POSITIONS = Object.freeze(["bottom-right", "bottom-left", "bottom-center", "top-right", "top-left", "top-center"]);

export function resolveWatermarkConfig(input, { defaultEnabled = true } = {}) {
  const globalWm = getConfig().watermark || {};
  const base = {
    enabled: globalWm.enabled ?? defaultEnabled,
    text: globalWm.text || DEFAULT_WATERMARK_TEXT,
    position: globalWm.position || "bottom-right",
    offsetX: Number(globalWm.offsetX || 0),
    offsetY: Number(globalWm.offsetY || 0),
    marginX: Number(globalWm.marginX ?? 36),
    marginY: Number(globalWm.marginY ?? 28),
    opacity: Number.isFinite(Number(globalWm.opacity)) ? Number(globalWm.opacity) : 0.55,
    font: globalWm.font || "SF-Pro",
    fontSize: globalWm.fontSize ?? null,
    weight: Number(globalWm.weight ?? 500),
    italic: Boolean(globalWm.italic),
    color: globalWm.color || "#ffffff",
    shadow: globalWm.shadow !== false,
  };
  if (input === undefined) return { ...base, enabled: defaultEnabled && base.enabled };
  if (input === false || input === null) return { ...base, enabled: false };
  if (input === true) return { ...base, enabled: true };
  if (typeof input === "string") return { ...base, enabled: Boolean(input.trim()), text: input.trim() };
  if (typeof input === "object") {
    return {
      ...base, ...input,
      enabled: input.enabled !== undefined ? Boolean(input.enabled) : true,
      text: input.text !== undefined ? String(input.text) : base.text,
      offsetX: Number(input.offsetX ?? base.offsetX),
      offsetY: Number(input.offsetY ?? base.offsetY),
      marginX: Number(input.marginX ?? base.marginX),
      marginY: Number(input.marginY ?? base.marginY),
      opacity: Math.max(0, Math.min(1, Number(input.opacity ?? base.opacity))),
      weight: Number(input.weight ?? base.weight),
    };
  }
  return base;
}

export async function drawWatermark(ctx, renderer, logicalW, logicalH, wmInput, opts = {}) {
  const wm = resolveWatermarkConfig(wmInput, opts);
  if (!wm.enabled || !wm.text || !wm.text.trim()) return;
  const minSide = Math.min(logicalW, logicalH);
  const fontSize = Math.max(14, Math.round(Number(wm.fontSize) || Math.max(20, Math.min(54, minSide * 0.025))));
  const marginX = Math.round(wm.marginX * (logicalW / 1920));
  const marginY = Math.round(wm.marginY * (logicalH / 1080));
  const pos = String(wm.position || "bottom-right").toLowerCase();
  const isTop = pos.startsWith("top"), isLeft = pos.endsWith("left"), isCenter = pos.endsWith("center");
  const align = isLeft ? "left" : isCenter ? "center" : "right";
  const baseline = isTop ? "top" : "bottom";
  const x = (isLeft ? marginX : isCenter ? logicalW / 2 : logicalW - marginX) + wm.offsetX;
  const y = (isTop ? marginY : logicalH - marginY) + wm.offsetY;
  const paintBox = {
    x: isLeft ? x : isCenter ? x - logicalW * 0.25 : x - logicalW * 0.5,
    y: isTop ? y : y - fontSize,
    w: Math.max(120, logicalW * 0.5),
    h: fontSize * 1.4,
  };
  const fillStyle = parsePaintSpec(wm.color, "#ffffff").kind === "none" ? "#ffffff" : resolveCanvasPaint(ctx, wm.color, paintBox, "#ffffff");

  ctx.save();
  ctx.globalAlpha = wm.opacity;
  if (wm.shadow) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
    ctx.shadowBlur = Math.max(4, Math.round(fontSize * 0.25));
    ctx.shadowOffsetY = 2;
  }
  if (renderer && typeof renderer.drawText === "function") {
    await renderer.drawText(ctx, wm.text, {
      x, y, fontSize, weight: wm.weight, italic: wm.italic, primaryFamily: wm.font,
      fillStyle, align, baseline, maxWidth: Math.max(160, logicalW - marginX * 2),
    });
  } else {
    ctx.font = `${wm.italic ? "italic " : ""}${wm.weight} ${fontSize}px "${wm.font}", sans-serif`;
    ctx.fillStyle = fillStyle; ctx.textAlign = align; ctx.textBaseline = baseline;
    ctx.fillText(wm.text, x, y);
  }
  ctx.restore();
}
