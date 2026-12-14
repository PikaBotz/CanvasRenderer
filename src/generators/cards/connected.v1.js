import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { createGenerator } from "../../core/builder.js";
import { BUNDLED_DEFAULTS_DIR } from "../../core/paths.js";
import { resolveScaledDimensions } from "../../core/quality.js";
import { applyColorOpacity, parsePaintSpec, resolveCanvasPaint } from "../../core/paint.js";
import { drawFittedImage, loadMediaImage } from "../../core/media.js";
import { drawWatermark } from "../../core/watermark.js";
import { getSharedRenderer, ensureBundledFontsRegistered, resolveFontFamily } from "../../renderer/index.js";

const DEFAULT_CHARACTER_PATH = path.join(BUNDLED_DEFAULTS_DIR, "girl.png");
const DEFAULT_BG_PATH = path.join(BUNDLED_DEFAULTS_DIR, "night_city.png");
const DEG_TO_RAD = Math.PI / 180;

/* ──────────────── 1:1 Procedural Component Geometries ──────────────── */

function drawTripleTriangle(ctx, x, y, w, h) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(w / 3464, h / 3464);
  ctx.fillStyle = "#ffffff";
  const xL = 1063, xR = 2400, xM = 1732;
  const ys = [0, 1158, 2310, 3464];
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(xM, ys[i]);
    ctx.lineTo(xR, ys[i + 1]);
    ctx.lineTo(xL, ys[i + 1]);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawStarWhite(ctx, x, y, w, h) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(w / 1080, h / 1081);
  ctx.fillStyle = "#ffffff";
  const cx = 540, cy = 541, r = 460;
  const a = 0.020 * r, b = 0.240 * r;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.bezierCurveTo(cx + a, cy - b, cx + b, cy - a, cx + r, cy);
  ctx.bezierCurveTo(cx + b, cy + a, cx + a, cy + b, cx, cy + r);
  ctx.bezierCurveTo(cx - a, cy + b, cx - b, cy + a, cx - r, cy);
  ctx.bezierCurveTo(cx - b, cy - a, cx - a, cy - b, cx, cy - r);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

const ZIGZAG_LEFT = [
  [46.5, 78.0], [175.7, 300.3], [58.4, 497.8], [192.0, 728.1], [58.6, 926.2],
  [196.1, 1152.7], [58.4, 1354.2], [208.2, 1584.6], [49.9, 1790.5],
];
const ZIGZAG_RIGHT = [
  [200.6, 78.0], [345.9, 292.1], [200.0, 506.0], [354.0, 736.4], [200.2, 934.5],
  [354.0, 1160.9], [200.0, 1362.5], [350.0, 1592.9], [199.9, 1782.4],
];
const ZIGZAG_COLS = [[0, 0], [500, 100], [1000, 0], [1500, 100], [2000, 0]];

function drawZigZagWhite(ctx, x, y, w, h) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(w / 2450, h / 1860);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 10;
  ctx.lineJoin = "miter";
  ctx.miterLimit = 4;
  for (const [dx, dy] of ZIGZAG_COLS) {
    ctx.beginPath();
    ctx.moveTo(ZIGZAG_LEFT[0][0] + dx, ZIGZAG_LEFT[0][1] + dy);
    for (let i = 1; i < ZIGZAG_LEFT.length; i++) ctx.lineTo(ZIGZAG_LEFT[i][0] + dx, ZIGZAG_LEFT[i][1] + dy);
    for (let i = ZIGZAG_RIGHT.length - 1; i >= 0; i--) ctx.lineTo(ZIGZAG_RIGHT[i][0] + dx, ZIGZAG_RIGHT[i][1] + dy);
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}

function resolveTextShadowSpec(specific, shared, defaults) {
  const raw = specific !== undefined ? specific : shared;
  if (raw === false) return { enabled: false };
  const obj = typeof raw === "object" && raw !== null ? raw : {};
  const enabled = raw !== undefined ? obj.enabled !== false : defaults.enabled;
  return {
    enabled,
    color: obj.color ?? defaults.color,
    opacity: Math.max(0, Math.min(1, Number(obj.opacity ?? defaults.opacity))),
    blur: Math.max(0, Math.min(120, Number(obj.blur ?? defaults.blur))),
    offsetX: Number(obj.offsetX ?? defaults.offsetX),
    offsetY: Number(obj.offsetY ?? defaults.offsetY),
  };
}

function resolveCenterShadowSpec(opts) {
  const raw = opts.backgroundShadow;
  if (raw === false) return { enabled: false };
  const obj = typeof raw === "object" && raw !== null ? raw : {};
  return {
    enabled: obj.enabled !== false,
    color: opts.shadowColor ?? obj.color ?? "#000000",
    opacity: Math.max(0, Math.min(1, Number(opts.shadowOpacity ?? obj.opacity ?? 0.92))),
    blur: Math.max(0, Math.min(300, Number(opts.shadowBlur ?? obj.blur ?? 120))),
    offsetX: Number(opts.shadowOffsetX ?? obj.offsetX ?? 0),
    offsetY: Number(opts.shadowOffsetY ?? obj.offsetY ?? 14),
  };
}

async function renderConnectedV1(opts = {}) {
  ensureBundledFontsRegistered();
  const makeStrips = opts.makeStrips !== false;
  const rawTitle = opts.title ?? "PIKABOTZ";
  const rawBody = opts.bodyText ?? "CONNECTED";
  const bgText = String(opts.bgText ?? "PBV1");
  const themeColor = opts.themeColor ?? opts.theme_colour ?? "#ff0381";

  const title = opts.uppercase !== false ? String(rawTitle).toUpperCase() : String(rawTitle);
  const bodyText = opts.uppercase !== false ? String(rawBody).toUpperCase() : String(rawBody);

  const [girlImg, backgroundImg, renderer] = await Promise.all([
    opts.character === false ? null : loadMediaImage(opts.character, { fallbackPath: DEFAULT_CHARACTER_PATH }),
    loadMediaImage(opts.background, { fallbackPath: DEFAULT_BG_PATH }),
    getSharedRenderer({
      ensureFonts: true,
      ensureApple: true,
      emojiFamily: opts.emojiFamily,
      emojiFallbackOrder: opts.emojiFallbackOrder,
      localEmojiDir: opts.localEmojiDir,
    }),
  ]);

  const width = 3840;
  const height = 1600;
  const cardCanvas = createCanvas(width, height);
  const ctx = cardCanvas.getContext("2d");

  // ── 1) Card Backdrop (supports custom image/color/gradient + blur, brightness & opacity) ──
  const bgBlur = Math.max(0, Math.min(80, Number(opts.backgroundBlur ?? 0)));
  const bgBrightness = Math.max(0, Math.min(3, Number.isFinite(Number(opts.backgroundBrightness)) ? Number(opts.backgroundBrightness) : 1));
  const bgOpacity = Math.max(0, Math.min(1, Number.isFinite(Number(opts.backgroundOpacity)) ? Number(opts.backgroundOpacity) : 1));
  const overlayOpacity = Math.max(0, Math.min(1, Number.isFinite(Number(opts.backgroundOverlayOpacity)) ? Number(opts.backgroundOverlayOpacity) : 0.6));

  if (backgroundImg) {
    ctx.save();
    ctx.globalAlpha = bgOpacity;
    const filters = [];
    if (bgBlur > 0) filters.push(`blur(${bgBlur}px)`);
    if (bgBrightness !== 1) filters.push(`brightness(${bgBrightness})`);
    if (filters.length > 0) ctx.filter = filters.join(" ");
    const bleed = bgBlur > 0 ? Math.ceil(bgBlur * 2) : 0;
    drawFittedImage(ctx, backgroundImg, -bleed, -bleed, width + bleed * 2, height + bleed * 2, { fit: "cover" });
    ctx.restore();
  } else if (opts.background && parsePaintSpec(opts.background, "transparent").kind !== "none") {
    ctx.save();
    ctx.globalAlpha = bgOpacity;
    if (bgBrightness !== 1) ctx.filter = `brightness(${bgBrightness})`;
    ctx.fillStyle = resolveCanvasPaint(ctx, opts.background, { x: 0, y: 0, w: width, h: height }, "#0b0d17");
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  if (overlayOpacity > 0) {
    ctx.fillStyle = `rgba(0, 0, 0, ${overlayOpacity})`;
    ctx.fillRect(0, 0, width, height);
  }

  // ── 2) Outlined Background Watermark Text (left-to-right, full-height & dead-center vertically) ──
  const bgTextOp = Math.max(0, Math.min(1, Number.isFinite(Number(opts.bgTextOpacity)) ? Number(opts.bgTextOpacity) : 0.2));
  if (bgText.trim() && bgTextOp > 0) {
    const bgFont = resolveFontFamily(opts.bgTextFont || "sonic", "Sonic Cut Thru Heavy Regular");
    const bgFontSize = 1300;
    const bgStartX = 160; // safe margin so slanted/italic first letters never clip on the left edge

    const bgMetrics = await renderer.measure(ctx, bgText, {
      fontSize: bgFontSize,
      weight: 400,
      primaryFamily: bgFont,
    });
    const bgAscent = bgMetrics.ascent || 860;
    const bgDescent = Number.isFinite(bgMetrics.descent) ? bgMetrics.descent : 0;
    const bgGlyphH = Math.max(1, bgAscent + bgDescent);
    const bgGlyphW = Math.max(1, bgMetrics.width || 800);

    // Match the iconic full-height backdrop span (~45px top & bottom margin) and fit wide strings cleanly
    const scaleY = Math.min(1.85, (height - 90) / bgGlyphH);
    const maxBgW = width - bgStartX - 80;
    const scaleX = bgGlyphW > maxBgW ? maxBgW / bgGlyphW : 1;

    ctx.save();
    ctx.globalAlpha = bgTextOp;
    ctx.lineJoin = "round";
    ctx.translate(bgStartX, height / 2);
    ctx.scale(scaleX, scaleY);

    const bgStrokePaint = resolveCanvasPaint(
      ctx,
      opts.bgTextColor ?? "#ffffff",
      { x: 0, y: -bgGlyphH / 2, w: bgGlyphW, h: bgGlyphH },
      "#ffffff",
    );
    await renderer.drawText(ctx, bgText, {
      x: 0,
      y: 0,
      fontSize: bgFontSize,
      weight: 400,
      primaryFamily: bgFont,
      align: "left",
      baseline: "middle",
      fill: false,
      strokeStyle: bgStrokePaint,
      lineWidth: 10,
      ellipsis: false,
    });
    ctx.restore();
  }

  // ── 3) Parallel 45° Right-Side White & Theme Diagonal Polygons ──
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.moveTo(width, 0);
  ctx.lineTo(2115, 0);
  ctx.lineTo(2115 + height, height);
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fill();

  const themeFill = resolveCanvasPaint(ctx, themeColor, { x: 2115, y: 0, w: width - 2115, h: height }, "#ff0381");
  ctx.fillStyle = themeFill;
  ctx.beginPath();
  ctx.moveTo(width, 0);
  ctx.lineTo(2605, 0);
  ctx.lineTo(2605 + height, height);
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fill();

  // ── 4) Parallel 45° Thick & Thin Theme Accent Strips ──
  ctx.save();
  ctx.fillStyle = resolveCanvasPaint(ctx, themeColor, { x: 0, y: 0, w: 2400, h: 150 }, "#ff0381");
  ctx.shadowColor = "rgba(0, 0, 0, 0.8)";
  ctx.shadowBlur = 24;
  ctx.shadowOffsetX = 18;
  ctx.shadowOffsetY = -18;
  ctx.translate(width - 1550, 40);
  ctx.rotate(45 * DEG_TO_RAD);
  ctx.fillRect(0, 0, 2400, 150);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = resolveCanvasPaint(ctx, themeColor, { x: 0, y: 0, w: 1500, h: 30 }, "#ff0381");
  ctx.shadowColor = "rgba(0, 0, 0, 0.7)";
  ctx.shadowBlur = 18;
  ctx.shadowOffsetX = 12;
  ctx.shadowOffsetY = -12;
  ctx.translate(width - 650, 650);
  ctx.rotate(45 * DEG_TO_RAD);
  ctx.fillRect(0, 0, 1500, 30);
  ctx.restore();

  // ── 5) Procedural Decorative Triangles, Circles & Stars ──
  drawTripleTriangle(ctx, 3450, 450, 280, 280);
  drawTripleTriangle(ctx, 3700, 50, 280, 280);

  ctx.save();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 10;
  ctx.beginPath();
  for (const [x, y] of [[3500, 150], [3100, 50], [3420, 450], [3800, 550], [3800, 1050]]) {
    ctx.moveTo(x + 30, y);
    ctx.arc(x, y, 30, 0, Math.PI * 2);
  }
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.translate(3090, 190);
  ctx.rotate(216 * DEG_TO_RAD);
  for (const [dx, dy] of [[0, 0], [-500, 300], [-900, -100]]) {
    drawStarWhite(ctx, -90 + dx, -90 + dy, dx ? 170 : 180, 180);
  }
  ctx.restore();

  // ── 6) Character Artwork with Isolated Dark + Theme Drop Shadows ──
  if (girlImg) {
    const girlImgX = 2010;
    const girlImgY = -120;
    const girlImgSize = 1900;
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.8)";
    ctx.shadowBlur = 40;
    ctx.shadowOffsetX = 25;
    ctx.shadowOffsetY = -25;
    ctx.drawImage(girlImg, girlImgX, girlImgY, girlImgSize, girlImgSize);
    ctx.shadowColor = applyColorOpacity(themeColor, 1, "#ff0381");
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 15;
    ctx.shadowOffsetY = -15;
    ctx.drawImage(girlImg, girlImgX, girlImgY, girlImgSize, girlImgSize);
    ctx.restore();
  }

  // ── 7) Foreground Title & Body Text (Outline Fonts + Drop Shadows + Custom Colors/Gradients) ──
  const primaryFont = resolveFontFamily(opts.font || "squid", "Game Of Squids");
  const titleFont = resolveFontFamily(opts.titleFont || primaryFont, primaryFont);
  const bodyFont = resolveFontFamily(opts.bodyFont || primaryFont, primaryFont);

  const titleColor = opts.titleColor ?? opts.TitleColor ?? "#ffffff";
  const bodyTextColor = opts.bodyTextColor ?? opts.BodyTextColor ?? "#ffffff";

  // Outline settings behind title & bodyText
  const titleOutlineColor = opts.titleOutlineColor ?? opts.outlineColor ?? themeColor;
  const titleOutlineOpacity = Math.max(0, Math.min(1, Number(opts.titleOutlineOpacity ?? opts.outlineOpacity ?? 1)));
  const titleOutlineBlur = Math.max(0, Math.min(60, Number(opts.titleOutlineBlur ?? opts.outlineBlur ?? 0)));
  const titleOutlineWidth = Math.max(0, Math.min(40, Number(opts.titleOutlineWidth ?? opts.outlineWidth ?? 10)));

  const bodyOutlineColor = opts.bodyOutlineColor ?? opts.outlineColor ?? themeColor;
  const bodyOutlineOpacity = Math.max(0, Math.min(1, Number(opts.bodyOutlineOpacity ?? opts.outlineOpacity ?? 1)));
  const bodyOutlineBlur = Math.max(0, Math.min(60, Number(opts.bodyOutlineBlur ?? opts.outlineBlur ?? 0)));
  const bodyOutlineWidth = Math.max(0, Math.min(40, Number(opts.bodyOutlineWidth ?? opts.outlineWidth ?? 10)));

  // Drop shadow settings on title & bodyText
  const sharedTextShadow = resolveTextShadowSpec(opts.textShadow, undefined, {
    enabled: Boolean(opts.textShadowColor || opts.textShadowBlur || opts.textShadowOffsetX || opts.textShadowOffsetY),
    color: opts.textShadowColor ?? "#000000",
    opacity: opts.textShadowOpacity ?? 0.78,
    blur: opts.textShadowBlur ?? 18,
    offsetX: opts.textShadowOffsetX ?? 0,
    offsetY: opts.textShadowOffsetY ?? 8,
  });
  const titleShadow = resolveTextShadowSpec(
    opts.titleShadow ?? (opts.titleShadowColor || opts.titleShadowBlur !== undefined ? {} : undefined),
    sharedTextShadow.enabled ? sharedTextShadow : undefined,
    {
      enabled: sharedTextShadow.enabled,
      color: opts.titleShadowColor ?? sharedTextShadow.color,
      opacity: opts.titleShadowOpacity ?? sharedTextShadow.opacity,
      blur: opts.titleShadowBlur ?? sharedTextShadow.blur,
      offsetX: opts.titleShadowOffsetX ?? sharedTextShadow.offsetX,
      offsetY: opts.titleShadowOffsetY ?? sharedTextShadow.offsetY,
    },
  );
  const bodyShadow = resolveTextShadowSpec(
    opts.bodyShadow ?? (opts.bodyShadowColor || opts.bodyShadowBlur !== undefined ? {} : undefined),
    sharedTextShadow.enabled ? sharedTextShadow : undefined,
    {
      enabled: sharedTextShadow.enabled,
      color: opts.bodyShadowColor ?? sharedTextShadow.color,
      opacity: opts.bodyShadowOpacity ?? sharedTextShadow.opacity,
      blur: opts.bodyShadowBlur ?? sharedTextShadow.blur,
      offsetX: opts.bodyShadowOffsetX ?? sharedTextShadow.offsetX,
      offsetY: opts.bodyShadowOffsetY ?? sharedTextShadow.offsetY,
    },
  );

  const titleGraphemes = renderer.segment(title);
  const truncatedTitle = titleGraphemes.length > 10 ? titleGraphemes.slice(0, 10).join("") + "..." : title;

  // 7a) Ghost Outline behind Title
  if (titleOutlineOpacity > 0 && titleOutlineWidth > 0) {
    ctx.save();
    ctx.globalAlpha = titleOutlineOpacity;
    if (titleOutlineBlur > 0) ctx.filter = `blur(${titleOutlineBlur}px)`;
    await renderer.drawText(ctx, truncatedTitle, {
      x: width / 2 - 655,
      y: 682 + 20,
      fontSize: 320,
      primaryFamily: titleFont,
      align: "center",
      baseline: "middle",
      fill: false,
      strokeStyle: resolveCanvasPaint(ctx, titleOutlineColor, { x: width / 2 - 1400, y: 500, w: 1500, h: 360 }, "#ff0381"),
      lineWidth: titleOutlineWidth,
      emoji: "skip",
    });
    ctx.restore();
  }

  // 7b) Main Title Fill (+ optional drop shadow)
  ctx.save();
  if (titleShadow.enabled) {
    ctx.shadowColor = applyColorOpacity(titleShadow.color, titleShadow.opacity, "#000000");
    ctx.shadowBlur = titleShadow.blur;
    ctx.shadowOffsetX = titleShadow.offsetX;
    ctx.shadowOffsetY = titleShadow.offsetY;
  }
  await renderer.drawText(ctx, truncatedTitle, {
    x: width / 2 - 700,
    y: 682,
    fontSize: 320,
    primaryFamily: titleFont,
    align: "center",
    baseline: "middle",
    fillStyle: resolveCanvasPaint(ctx, titleColor, { x: width / 2 - 1400, y: 500, w: 1500, h: 360 }, "#ffffff"),
  });
  ctx.restore();

  // 7c) Ghost Outline behind BodyText
  if (bodyOutlineOpacity > 0 && bodyOutlineWidth > 0) {
    ctx.save();
    ctx.globalAlpha = bodyOutlineOpacity;
    if (bodyOutlineBlur > 0) ctx.filter = `blur(${bodyOutlineBlur}px)`;
    await renderer.drawText(ctx, bodyText, {
      x: width / 2 - 355,
      y: 930 + 20,
      fontSize: 250,
      primaryFamily: bodyFont,
      align: "center",
      baseline: "middle",
      fill: false,
      strokeStyle: resolveCanvasPaint(ctx, bodyOutlineColor, { x: width / 2 - 1150, y: 780, w: 1500, h: 300 }, "#ff0381"),
      lineWidth: bodyOutlineWidth,
      emoji: "skip",
    });
    ctx.restore();
  }

  // 7d) Main BodyText Fill (+ optional drop shadow)
  ctx.save();
  if (bodyShadow.enabled) {
    ctx.shadowColor = applyColorOpacity(bodyShadow.color, bodyShadow.opacity, "#000000");
    ctx.shadowBlur = bodyShadow.blur;
    ctx.shadowOffsetX = bodyShadow.offsetX;
    ctx.shadowOffsetY = bodyShadow.offsetY;
  }
  await renderer.drawText(ctx, bodyText, {
    x: width / 2 - 400,
    y: 930,
    fontSize: 250,
    primaryFamily: bodyFont,
    align: "center",
    baseline: "middle",
    fillStyle: resolveCanvasPaint(ctx, bodyTextColor, { x: width / 2 - 1150, y: 780, w: 1500, h: 300 }, "#ffffff"),
  });
  ctx.restore();

  // ── 8) Procedural Left Zig-Zag Accent, Theme Underline Bar & Right Trapezoid Pill ──
  ctx.save();
  ctx.globalAlpha = 0.5;
  drawZigZagWhite(ctx, 150, 840, 550, 200);
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = resolveCanvasPaint(ctx, themeColor, { x: 180, y: 1060, w: 950, h: 20 }, "#ff0381");
  ctx.lineWidth = 15;
  ctx.beginPath();
  ctx.moveTo(180, 1070);
  ctx.lineTo(1130, 1070);
  ctx.stroke();

  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(2030, 1120);
  ctx.lineTo(2330, 1120);
  ctx.lineTo(2330, 1170);
  ctx.lineTo(2150, 1170);
  ctx.closePath();
  ctx.stroke();

  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.moveTo(2000, 1100);
  ctx.lineTo(2300, 1100);
  ctx.lineTo(2300, 1150);
  ctx.lineTo(2120, 1150);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // When `makeStrips` is false, return the scaled cardCanvas directly (with watermark)
  if (!makeStrips) {
    await drawWatermark(ctx, renderer, width, height, opts.watermark, { defaultEnabled: true });
    const scaled = resolveScaledDimensions(width, height, opts.quality || "4k", { maxPixels: opts.maxPixels });
    if (scaled.width === width && scaled.height === height) return cardCanvas;
    const out = createCanvas(scaled.width, scaled.height);
    out.getContext("2d").drawImage(cardCanvas, 0, 0, scaled.width, scaled.height);
    return out;
  }

  // ── 9) Composite: Zoomed Blurred Outer Backdrop + Centered 80% Card with Drop Shadow ──
  const outCanvas = createCanvas(width, height);
  const ctx2 = outCanvas.getContext("2d");

  const outerBlur = Math.max(0, Math.min(80, Number(opts.outerBlur ?? 18)));
  ctx2.save();
  if (outerBlur > 0) ctx2.filter = `blur(${outerBlur}px)`;
  ctx2.translate(width / 2, height / 2);
  ctx2.scale(1.2, 1.2);
  ctx2.drawImage(cardCanvas, -width / 2, -height / 2);
  ctx2.restore();

  ctx2.fillStyle = "rgba(0, 0, 0, 0.5)";
  ctx2.fillRect(0, 0, width, height);

  // Subtle blurred diagonal background stripes overlay
  ctx2.save();
  ctx2.filter = "blur(12px)";
  ctx2.fillStyle = "#b8b8b8";
  ctx2.globalAlpha = 0.06;
  ctx2.translate(width / 2, height / 2);
  ctx2.scale(6, 6);
  ctx2.rotate(20 * DEG_TO_RAD);
  ctx2.translate(-width / 2, -height / 2);
  for (let i = 0; i < 10; i++) ctx2.fillRect(((width - 1000) / 2) + i * 100, 0, 50, height);
  ctx2.restore();

  // Centered 80% Foreground Card + Dedicated Shadow Pass (separated from `contrast()` filter so Skia always renders the shadow!)
  const cardW = width * 0.8;
  const cardH = height * 0.8;
  const cardX = (width - cardW) / 2;
  const cardY = (height - cardH) / 2;

  const centerShadow = resolveCenterShadowSpec(opts);
  if (centerShadow.enabled && centerShadow.opacity > 0) {
    ctx2.save();
    ctx2.shadowColor = applyColorOpacity(centerShadow.color, centerShadow.opacity, "#000000");
    ctx2.shadowBlur = centerShadow.blur;
    ctx2.shadowOffsetX = centerShadow.offsetX;
    ctx2.shadowOffsetY = centerShadow.offsetY;
    ctx2.fillStyle = "#000000";
    ctx2.fillRect(cardX + 4, cardY + 4, cardW - 8, cardH - 8);
    ctx2.restore();
  }

  ctx2.save();
  ctx2.filter = "contrast(0.92)";
  ctx2.drawImage(cardCanvas, cardX, cardY, cardW, cardH);
  ctx2.restore();

  // Crisp theme underline directly beneath the foreground card
  ctx2.save();
  ctx2.fillStyle = resolveCanvasPaint(ctx2, themeColor, { x: cardX + 16, y: cardY + cardH + 13, w: cardW - 32, h: 16 }, "#ff0381");
  ctx2.fillRect(cardX + 16, cardY + cardH + 13, cardW - 32, 16);
  ctx2.restore();

  await drawWatermark(ctx2, renderer, width, height, opts.watermark, { defaultEnabled: true });

  const scaled = resolveScaledDimensions(width, height, opts.quality || "4k", { maxPixels: opts.maxPixels });
  if (scaled.width === width && scaled.height === height) return outCanvas;
  const finalCanvas = createCanvas(scaled.width, scaled.height);
  finalCanvas.getContext("2d").drawImage(outCanvas, 0, 0, scaled.width, scaled.height);
  return finalCanvas;
}

export const connected = createGenerator({
  name: "connected",
  aliases: ["connectedThumbnail"],
  category: "cards",
  description: "Neon cyberpunk connection/status banner with customizable theme, typography, outlines, shadows & backdrop controls.",
  defaultVersion: "1",
  versionsMap: { "1": renderConnectedV1 },
  defaults: {
    title: "PIKABOTZ",
    bodyText: "CONNECTED",
    bgText: "PBV1",
    themeColor: "#ff0381",
    titleColor: "#ffffff",
    bodyTextColor: "#ffffff",
    bgTextColor: "#ffffff",
    bgTextOpacity: 0.2,
    backgroundBlur: 0,
    backgroundBrightness: 1,
    backgroundShadow: true,
    shadowColor: "#000000",
    shadowOpacity: 0.92,
    makeStrips: true,
    quality: "4k",
  },
  schema: {
    title: { type: "string" },
    bodyText: { type: "string" },
    bgText: { type: "string" },
    themeColor: {},
    titleColor: {},
    bodyTextColor: {},
    bgTextColor: {},
    bgTextOpacity: { type: "number", min: 0, max: 1 },
    backgroundBlur: { type: "number", min: 0, max: 80 },
    backgroundBrightness: { type: "number", min: 0, max: 3 },
    backgroundOpacity: { type: "number", min: 0, max: 1 },
    backgroundOverlayOpacity: { type: "number", min: 0, max: 1 },
    backgroundShadow: {},
    shadowColor: {},
    shadowOpacity: { type: "number", min: 0, max: 1 },
    shadowBlur: { type: "number", min: 0, max: 300 },
    shadowOffsetX: { type: "number" },
    shadowOffsetY: { type: "number" },
    outlineColor: {},
    outlineOpacity: { type: "number", min: 0, max: 1 },
    outlineBlur: { type: "number", min: 0, max: 60 },
    outlineWidth: { type: "number", min: 0, max: 40 },
    titleOutlineColor: {},
    titleOutlineOpacity: { type: "number", min: 0, max: 1 },
    titleOutlineBlur: { type: "number", min: 0, max: 60 },
    bodyOutlineColor: {},
    bodyOutlineOpacity: { type: "number", min: 0, max: 1 },
    bodyOutlineBlur: { type: "number", min: 0, max: 60 },
    textShadow: {},
    textShadowColor: {},
    textShadowOpacity: { type: "number", min: 0, max: 1 },
    textShadowBlur: { type: "number", min: 0, max: 120 },
    titleShadow: {},
    titleShadowColor: {},
    titleShadowOpacity: { type: "number", min: 0, max: 1 },
    titleShadowBlur: { type: "number", min: 0, max: 120 },
    bodyShadow: {},
    bodyShadowColor: {},
    bodyShadowOpacity: { type: "number", min: 0, max: 1 },
    bodyShadowBlur: { type: "number", min: 0, max: 120 },
    makeStrips: { type: "boolean" },
    character: {},
    background: {},
  },
});
export const connectedThumbnail = connected;
