import { createCanvas } from "@napi-rs/canvas";
import { createGenerator } from "../../core/builder.js";
import { resolveScaledDimensions } from "../../core/quality.js";
import { parsePaintSpec, resolveCanvasPaint } from "../../core/paint.js";
import { drawFittedImage, loadMediaImage, looksLikeImageInput } from "../../core/media.js";
import { drawWatermark } from "../../core/watermark.js";
import { getSharedRenderer, resolveFontFamily } from "../../renderer/index.js";

const LOGICAL_W = 3840;
const LOGICAL_H = 2550;

async function renderMultiStrokeV1(opts) {
  const { scale, width, height } = resolveScaledDimensions(LOGICAL_W, LOGICAL_H, opts.quality, { maxPixels: opts.maxPixels });
  const renderer = await getSharedRenderer({
    ensureFonts: true, ensureApple: true,
    emojiFamily: opts.emojiFamily, emojiFallbackOrder: opts.emojiFallbackOrder, localEmojiDir: opts.localEmojiDir,
  });

  const displayText = opts.uppercase !== false ? String(opts.text || "PIKABOTZ").toUpperCase() : String(opts.text || "PIKABOTZ");
  const fontSize = Number(opts.fontSize || 400);
  const fontFamily = resolveFontFamily(opts.font || "archivo", "ArchivoBlack-Regular");
  const strokeWidth = Number(opts.strokeWidth || 6);

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);

  const bgSpec = opts.background ?? "#000000";
  if (looksLikeImageInput(bgSpec)) {
    const bgImg = await loadMediaImage(bgSpec);
    if (bgImg) drawFittedImage(ctx, bgImg, 0, 0, LOGICAL_W, LOGICAL_H, { fit: "cover" });
  } else if (parsePaintSpec(bgSpec, "#000000").kind !== "none") {
    ctx.fillStyle = resolveCanvasPaint(ctx, bgSpec, { x: 0, y: 0, w: LOGICAL_W, h: LOGICAL_H }, "#000000");
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
  }

  const stripLogicalH = Math.round(fontSize * 1.65);
  const stripCanvas = createCanvas(Math.max(16, Math.round(LOGICAL_W * scale)), Math.max(16, Math.round(stripLogicalH * scale)));
  const sctx = stripCanvas.getContext("2d");
  sctx.scale(scale, scale);

  for (const { yOffset, fadeDir } of [
    { yOffset: -fontSize, fadeDir: "down" }, { yOffset: -fontSize * 0.5, fadeDir: "down" },
    { yOffset: fontSize, fadeDir: "up" }, { yOffset: fontSize * 0.5, fadeDir: "up" },
  ]) {
    sctx.save(); sctx.setTransform(1, 0, 0, 1, 0, 0); sctx.clearRect(0, 0, stripCanvas.width, stripCanvas.height); sctx.restore();
    sctx.save();
    sctx.globalCompositeOperation = "source-over";
    await renderer.drawText(sctx, displayText, {
      x: LOGICAL_W / 2, y: stripLogicalH / 2, fontSize, primaryFamily: fontFamily,
      align: "center", baseline: "middle", fill: false,
      strokeStyle: resolveCanvasPaint(sctx, opts.strokeColor ?? "#f97316", { x: 200, y: 0, w: LOGICAL_W - 400, h: stripLogicalH }, "#f97316"),
      lineWidth: strokeWidth, maxWidth: LOGICAL_W - 220,
    });
    sctx.globalCompositeOperation = "destination-in";
    const maskGrad = sctx.createLinearGradient(0, stripLogicalH / 2 - fontSize * 0.45, 0, stripLogicalH / 2 + fontSize * 0.45);
    if (fadeDir === "down") { maskGrad.addColorStop(0, "rgba(255,255,255,0.92)"); maskGrad.addColorStop(0.55, "rgba(255,255,255,0.40)"); maskGrad.addColorStop(1, "rgba(255,255,255,0)"); }
    else { maskGrad.addColorStop(0, "rgba(255,255,255,0)"); maskGrad.addColorStop(0.45, "rgba(255,255,255,0.40)"); maskGrad.addColorStop(1, "rgba(255,255,255,0.92)"); }
    sctx.fillStyle = maskGrad;
    sctx.fillRect(0, 0, LOGICAL_W, stripLogicalH);
    sctx.restore();
    ctx.drawImage(stripCanvas, 0, Math.round(LOGICAL_H / 2 + yOffset - stripLogicalH / 2), LOGICAL_W, stripLogicalH);
  }

  await renderer.drawText(ctx, displayText, {
    x: LOGICAL_W / 2, y: LOGICAL_H / 2, fontSize, primaryFamily: fontFamily,
    align: "center", baseline: "middle",
    fillStyle: resolveCanvasPaint(ctx, opts.textColor ?? "#ffffff", { x: 200, y: LOGICAL_H / 2 - fontSize / 2, w: LOGICAL_W - 400, h: fontSize }, "#ffffff"),
    maxWidth: LOGICAL_W - 220,
  });

  await drawWatermark(ctx, renderer, LOGICAL_W, LOGICAL_H, opts.watermark, { defaultEnabled: true });
  return canvas;
}

export const multiStroke = createGenerator({
  name: "multiStroke",
  aliases: ["multiStrokeText", "mstext"],
  category: "logos",
  description: "Layered echo-stroke typography poster with Unicode + Emoji support.",
  defaultVersion: "1",
  versionsMap: { "1": renderMultiStrokeV1 },
  defaults: { text: "PIKABOTZ", textColor: "#ffffff", strokeColor: "#f97316", strokeWidth: 6, background: "#000000", font: "archivo", fontSize: 400, uppercase: true, quality: "4k" },
  schema: { text: { type: "string", required: true }, textColor: {}, strokeColor: {}, strokeWidth: { type: "number", min: 1, max: 32 }, font: { type: "string" }, fontSize: { type: "number", min: 80, max: 720 }, uppercase: { type: "boolean" } },
});
export const multiStrokeText = multiStroke;
