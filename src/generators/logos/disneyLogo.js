import { createCanvas } from "@napi-rs/canvas";
import { createGenerator } from "../../core/builder.js";
import { resolveScaledDimensions } from "../../core/quality.js";
import { parsePaintSpec, resolveCanvasPaint } from "../../core/paint.js";
import { drawFittedImage, loadMediaImage, looksLikeImageInput } from "../../core/media.js";
import { renderBundledSvgCanvas } from "../../core/svg.js";
import { drawWatermark } from "../../core/watermark.js";
import { getSharedRenderer, resolveFontFamily } from "../../renderer/index.js";

const LOGICAL_W = 3840;
const LOGICAL_H = 3840;

async function renderDisneyCore(opts, isV2) {
  const { scale, width, height } = resolveScaledDimensions(LOGICAL_W, LOGICAL_H, opts.quality, { maxPixels: opts.maxPixels });
  const renderer = await getSharedRenderer({
    ensureFonts: true, ensureApple: true,
    emojiFamily: opts.emojiFamily, emojiFallbackOrder: opts.emojiFallbackOrder, localEmojiDir: opts.localEmojiDir,
  });

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);

  const bgSpec = opts.background ?? "disney";
  if (looksLikeImageInput(bgSpec)) {
    const bgImg = await loadMediaImage(bgSpec);
    if (bgImg) drawFittedImage(ctx, bgImg, 0, 0, LOGICAL_W, LOGICAL_H, { fit: "cover" });
  } else if (parsePaintSpec(bgSpec, "disney").kind !== "none") {
    ctx.fillStyle = resolveCanvasPaint(ctx, bgSpec, { x: 0, y: 0, w: LOGICAL_W, h: LOGICAL_H }, "#07012d");
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
  }

  const castleTargetW = isV2 ? 2550 : 2880;
  const castleTargetH = Math.round(castleTargetW * (2532 / 3601));
  const castleCanvas = await renderBundledSvgCanvas("disney-castle.svg", {
    width: Math.max(256, Math.round(castleTargetW * scale)),
    height: Math.max(180, Math.round(castleTargetH * scale)),
    tint: opts.castleColor ?? "#1f68b7",
  });
  ctx.drawImage(castleCanvas, (LOGICAL_W - castleTargetW) / 2, (LOGICAL_H - castleTargetH) / 2 + (isV2 ? -470 : -280), castleTargetW, castleTargetH);

  const primaryFont = resolveFontFamily(opts.font || "disney", "waltograph42");
  const subFont = resolveFontFamily(opts.subFont || "sf-pro", "SF-Pro");

  if (!isV2) {
    const g = renderer.segment(String(opts.text ?? opts.text1 ?? "PikaBotz").trim());
    await renderer.drawText(ctx, g.length > 18 ? g.slice(0, 18).join("") : g.join(""), {
      x: LOGICAL_W / 2, y: LOGICAL_H / 2 + 980, fontSize: Number(opts.fontSize || 700),
      primaryFamily: primaryFont,
      fillStyle: resolveCanvasPaint(ctx, opts.textColor ?? "#ffffff", { x: 300, y: LOGICAL_H / 2 + 450, w: LOGICAL_W - 600, h: 700 }, "#ffffff"),
      align: "center", baseline: "alphabetic", maxWidth: LOGICAL_W - 240,
    });
  } else {
    const g1 = renderer.segment(String(opts.text1 ?? opts.text ?? "PikaBotz").trim());
    await renderer.drawText(ctx, g1.length > 18 ? g1.slice(0, 18).join("") : g1.join(""), {
      x: LOGICAL_W / 2, y: LOGICAL_H / 2 + 620, fontSize: Number(opts.fontSize || 500),
      primaryFamily: primaryFont,
      fillStyle: resolveCanvasPaint(ctx, opts.textColor ?? "#ffffff", { x: 300, y: LOGICAL_H / 2 + 120, w: LOGICAL_W - 600, h: 520 }, "#ffffff"),
      align: "center", baseline: "alphabetic", maxWidth: LOGICAL_W - 240,
    });
    const raw2 = String(opts.text2 ?? opts.subtitle ?? "Studios").trim();
    const g2 = renderer.segment(opts.preserveSubCase ? raw2 : raw2.toLowerCase());
    await renderer.drawText(ctx, g2.length > 16 ? g2.slice(0, 16).join("") : g2.join(""), {
      x: LOGICAL_W / 2, y: LOGICAL_H / 2 + 1200, fontSize: Number(opts.subFontSize || 580),
      primaryFamily: subFont,
      fillStyle: resolveCanvasPaint(ctx, opts.subColor ?? opts.textColor ?? "#ffffff", { x: 300, y: LOGICAL_H / 2 + 700, w: LOGICAL_W - 600, h: 600 }, "#ffffff"),
      align: "center", baseline: "alphabetic", maxWidth: LOGICAL_W - 240,
    });
  }

  await drawWatermark(ctx, renderer, LOGICAL_W, LOGICAL_H, opts.watermark, { defaultEnabled: true });
  return canvas;
}

export const disneyLogo = createGenerator({
  name: "disneyLogo",
  aliases: ["disney", "disneyLogoV1", "disneyLogoV2", "disneyLogo2"],
  category: "logos",
  description: "Classic fairytale castle logo using bundled vector SVG (v1: single line, v2: title + subtitle).",
  defaultVersion: "1",
  versionsMap: { "1": (opts) => renderDisneyCore(opts, false), "2": (opts) => renderDisneyCore(opts, true) },
  defaults: { text: "PikaBotz", text1: "PikaBotz", text2: "studios", background: "disney", castleColor: "#1f68b7", textColor: "#ffffff", quality: "4k" },
  schema: {
    text: { type: "string" }, text1: { type: "string" }, text2: { type: "string" },
    castleColor: {}, textColor: {}, subColor: {}, font: { type: "string" }, subFont: { type: "string" },
    fontSize: { type: "number", min: 80, max: 1200 }, subFontSize: { type: "number", min: 80, max: 1200 }, preserveSubCase: { type: "boolean" },
  },
});
export const disneyLogoV1 = (opts) => (opts === undefined ? disneyLogo().version(1) : disneyLogo({ ...opts, version: 1 }));
export const disneyLogoV2 = (opts) => (opts === undefined ? disneyLogo().version(2) : disneyLogo({ ...opts, version: 2 }));
