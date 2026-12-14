import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { createGenerator } from "../../core/builder.js";
import { BUNDLED_DEFAULTS_DIR } from "../../core/paths.js";
import { resolveScaledDimensions } from "../../core/quality.js";
import { loadMediaImage, createDefaultAvatarCanvas } from "../../core/media.js";
import { drawWatermark } from "../../core/watermark.js";
import { deriveThemePalette, resolveCanvasPaint } from "../../core/paint.js";
import { getSharedRenderer, ensureRankUpFonts, ensureBundledFontsRegistered, RANKUP_FONT_FAMILIES, resolveFontFamily } from "../../renderer/index.js";
import { formatCompactLevel, formatCompactMetric } from "./rankUp.v1.js";

const DEFAULT_BG_PATH = path.join(BUNDLED_DEFAULTS_DIR, "night_city.png");
const LOGICAL_W = 1920, LOGICAL_H = 1080;
const SANS_STACK =
  `"${RANKUP_FONT_FAMILIES.bold}", "SF-Pro", "SF Pro", "Noto Sans", "Segoe UI", "DejaVu Sans", sans-serif`;
const ITALIC_STACK =
  `"${RANKUP_FONT_FAMILIES.italic}", "SF-Pro", "SF Pro", "Noto Sans", "Segoe UI", sans-serif`;
const BRUSH_STACK =
  `"${RANKUP_FONT_FAMILIES.brush}", "${RANKUP_FONT_FAMILIES.brushNative}", "${RANKUP_FONT_FAMILIES.brushFallback}", "ArchivoBlack-Regular", sans-serif`;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function drawFourPointStar(ctx, cx, cy, r, color = "#fde047", alpha = 0.92, glowColor = "#f59e0b") {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = r * 1.6;
  ctx.fillStyle = color;
  ctx.beginPath();
  const inner = r * 0.20;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? r : inner;
    const px = cx + Math.cos(a) * rad;
    const py = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawGoldCrown(ctx, cx, cy, scale, angleRad, { withRays = false, withDashes = false, pal = deriveThemePalette("gold", "gold") } = {}) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angleRad);
  ctx.scale(scale, scale);

  // Diagonal burst rays behind the top hero crown
  if (withRays) {
    const rays = [
      [-155, -72, -88, -16],
      [-182, 16, -98, 26],
      [155, -72, 88, -16],
      [182, 16, 98, 26],
    ];
    for (const [x1, y1, x2, y2] of rays) {
      const rg = ctx.createLinearGradient(x1, y1, x2, y2);
      rg.addColorStop(0, `rgba(${pal.rgb}, 0)`);
      rg.addColorStop(0.55, "rgba(253, 224, 71, 0.85)");
      rg.addColorStop(1, "rgba(245, 158, 11, 0.2)");
      ctx.save();
      ctx.shadowColor = pal.deep;
      ctx.shadowBlur = 18;
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2 - 6);
      ctx.lineTo(x2, y2 + 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  // Small accent dashes around avatar crown
  if (withDashes) {
    const dashes = [
      [-92, 4, -122, -14],
      [-98, 42, -130, 44],
      [90, -14, 116, -34],
      [96, 22, 122, 14],
    ];
    ctx.save();
    ctx.strokeStyle = pal.bright;
    ctx.lineWidth = 6.5;
    ctx.lineCap = "round";
    ctx.shadowColor = pal.deep;
    ctx.shadowBlur = 14;
    for (const [x1, y1, x2, y2] of dashes) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  const traceCrown = () => {
    ctx.beginPath();
    ctx.moveTo(-70, 40);
    ctx.lineTo(-92, -30);
    ctx.lineTo(-34, 8);
    ctx.lineTo(0, -64);
    ctx.lineTo(34, 8);
    ctx.lineTo(92, -30);
    ctx.lineTo(70, 40);
    ctx.closePath();
  };

  // Golden outer glow
  ctx.save();
  ctx.shadowColor = pal.deep;
  ctx.shadowBlur = 32;
  ctx.strokeStyle = pal.deep;
  ctx.lineWidth = 15;
  traceCrown();
  ctx.stroke();
  ctx.restore();

  // Warm gold-yellow body stroke
  const bodyGrad = ctx.createLinearGradient(0, -68, 0, 56);
  bodyGrad.addColorStop(0, pal.lightest);
  bodyGrad.addColorStop(0.45, pal.primary);
  bodyGrad.addColorStop(1, "#ea580c");
  ctx.strokeStyle = bodyGrad;
  ctx.lineWidth = 10.5;
  traceCrown();
  ctx.stroke();

  // Base curved ribbon under crown
  ctx.save();
  ctx.shadowColor = pal.deep;
  ctx.shadowBlur = 20;
  ctx.strokeStyle = bodyGrad;
  ctx.lineWidth = 9.5;
  ctx.beginPath();
  ctx.moveTo(-66, 56);
  ctx.quadraticCurveTo(0, 42, 66, 56);
  ctx.stroke();
  ctx.restore();

  // 3 glowing golden crown tip orbs
  const orbs = [
    [-94, -36, 9.5],
    [0, -72, 11.5],
    [94, -36, 9.5],
  ];
  for (const [ox, oy, or] of orbs) {
    ctx.save();
    ctx.shadowColor = pal.bright;
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(ox, oy, or, 0, Math.PI * 2);
    ctx.fillStyle = pal.light;
    ctx.fill();
    ctx.strokeStyle = pal.deep;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

function drawGoldChevrons(ctx, cx, topY, pal = deriveThemePalette("gold", "gold")) {
  const layers = [
    { dy: 0, alpha: 0.96, c1: pal.light, c2: pal.deep, blur: 28 },
    { dy: 56, alpha: 0.62, c1: pal.primary, c2: pal.deep, blur: 18 },
    { dy: 112, alpha: 0.30, c1: pal.deep, c2: pal.dark, blur: 10 },
  ];

  for (const l of layers) {
    ctx.save();
    ctx.globalAlpha = l.alpha;
    ctx.shadowColor = pal.deep;
    ctx.shadowBlur = l.blur;

    const y = topY + l.dy;
    const grad = ctx.createLinearGradient(cx, y, cx, y + 72);
    grad.addColorStop(0, l.c1);
    grad.addColorStop(1, l.c2);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(cx, y);
    ctx.lineTo(cx + 54, y + 50);
    ctx.lineTo(cx + 54, y + 80);
    ctx.lineTo(cx, y + 30);
    ctx.lineTo(cx - 54, y + 80);
    ctx.lineTo(cx - 54, y + 50);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

async function drawGoldDryBrushHeroTitle(ctx, renderer, { title = "LEVEL UP", titleFont, titleColor = null, pal }) {
  const offW = 1600;
  const offH = 400;
  const off = createCanvas(offW, offH);
  const octx = off.getContext("2d");
  const rand = mulberry32(2026321);

  const primaryFamily = resolveFontFamily(titleFont || "brush", RANKUP_FONT_FAMILIES.brushNative);
  const cleanTitle = String(title || "LEVEL UP").trim() || "LEVEL UP";
  const lastSpace = cleanTitle.lastIndexOf(" ");
  const hasTwoParts = !titleColor && lastSpace > 0;
  const word1 = hasTwoParts ? cleanTitle.slice(0, lastSpace) : cleanTitle;
  const word2 = hasTwoParts ? cleanTitle.slice(lastSpace + 1) : "";

  octx.save();
  octx.transform(1, -0.024, -0.035, 1, 32, 22);

  let fontSize = 252;
  const maxHeroW = offW - 140;
  let gap = hasTwoParts ? 54 : 0;
  let m1 = await renderer.measure(octx, word1, { fontSize, weight: 400, primaryFamily });
  let m2 = hasTwoParts ? await renderer.measure(octx, word2, { fontSize, weight: 400, primaryFamily }) : { width: 0 };
  while (m1.width + gap + m2.width > maxHeroW && fontSize > 110) {
    fontSize -= 10;
    gap = hasTwoParts ? Math.round(fontSize * 0.21) : 0;
    m1 = await renderer.measure(octx, word1, { fontSize, weight: 400, primaryFamily });
    m2 = hasTwoParts ? await renderer.measure(octx, word2, { fontSize, weight: 400, primaryFamily }) : { width: 0 };
  }

  const w1 = m1.width;
  const w2 = m2.width;
  const totalW = w1 + gap + w2;
  const startX = (offW - totalW) / 2 - 12;
  const baseY = 200;

  let fill1;
  if (titleColor) {
    fill1 = resolveCanvasPaint(octx, titleColor, { x: startX, y: baseY - fontSize / 2, w: Math.max(80, totalW), h: fontSize }, pal.primary);
  } else {
    const g1 = octx.createLinearGradient(startX, baseY - 120, startX + w1, baseY + 120);
    g1.addColorStop(0, "#ffffff");
    g1.addColorStop(0.55, "#f1f5f9");
    g1.addColorStop(1, "#cbd5e1");
    fill1 = g1;
  }

  octx.save();
  octx.shadowColor = "rgba(0, 0, 0, 0.92)";
  octx.shadowBlur = 24;
  octx.shadowOffsetY = 9;
  octx.lineJoin = "round";
  await renderer.drawText(octx, word1, {
    x: startX,
    y: baseY,
    fontSize,
    weight: 400,
    primaryFamily,
    fillStyle: fill1,
    strokeStyle: "rgba(8, 10, 18, 0.9)",
    lineWidth: 10,
    align: "left",
    baseline: "middle",
    maxWidth: maxHeroW,
  });
  octx.restore();

  if (hasTwoParts && word2) {
    const upX = startX + w1 + gap;
    const g2 = octx.createLinearGradient(upX, baseY - 125, upX + w2, baseY + 115);
    g2.addColorStop(0, pal.light);
    g2.addColorStop(0.38, pal.primary);
    g2.addColorStop(0.76, pal.deep);
    g2.addColorStop(1, pal.accent);

    octx.save();
    octx.shadowColor = `rgba(${pal.deepRgb}, 0.78)`;
    octx.shadowBlur = 34;
    octx.lineJoin = "round";
    await renderer.drawText(octx, word2, {
      x: upX,
      y: baseY,
      fontSize,
      weight: 400,
      primaryFamily,
      fillStyle: g2,
      strokeStyle: "rgba(18, 10, 2, 0.85)",
      lineWidth: 10,
      align: "left",
      baseline: "middle",
    });
    octx.restore();
  }

  // Dry-brush bristle grain inside the glyphs
  octx.save();
  octx.globalCompositeOperation = "source-atop";
  for (let i = 0; i < 440; i++) {
    const bx = startX - 20 + rand() * (totalW + 40);
    const by = baseY - 120 + rand() * 240;
    const len = 18 + rand() * 72;
    const thick = 0.8 + rand() * 2.2;
    octx.fillStyle = rand() > 0.45 ? "rgba(255, 255, 255, 0.16)" : "rgba(18, 10, 2, 0.20)";
    octx.fillRect(bx, by, len, thick);
  }
  octx.restore();

  // Fine dry-brush cutouts along outer bristle edges
  octx.save();
  octx.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 110; i++) {
    const cx = startX + rand() * totalW;
    const cy = baseY - 115 + rand() * 230;
    const len = 14 + rand() * 52;
    const h = 0.8 + rand() * 1.9;
    octx.fillStyle = `rgba(0, 0, 0, ${0.14 + rand() * 0.34})`;
    octx.fillRect(cx, cy, len, h);
  }
  octx.restore();

  // Theme underline brush stroke beneath first word
  octx.save();
  octx.shadowColor = pal.deep;
  octx.shadowBlur = 18;
  const sw1 = octx.createLinearGradient(startX, baseY + 124, startX + w1, baseY + 102);
  sw1.addColorStop(0, `rgba(${pal.rgb}, 0)`);
  sw1.addColorStop(0.2, pal.primary);
  sw1.addColorStop(0.75, pal.deep);
  sw1.addColorStop(1, `rgba(${pal.deepRgb}, 0)`);
  octx.fillStyle = sw1;
  octx.beginPath();
  octx.moveTo(startX + 10, baseY + 132);
  octx.lineTo(startX + w1 - 12, baseY + 104);
  octx.lineTo(startX + w1 - 4, baseY + 114);
  octx.lineTo(startX + 16, baseY + 140);
  octx.closePath();
  octx.fill();
  octx.restore();

  octx.restore();
  ctx.drawImage(off, (LOGICAL_W - offW) / 2, 134);
}

async function drawTrackedText(ctx, renderer, text, cx, y, { fontSize = 36, weight = 600, italic = true, primaryFamily = RANKUP_FONT_FAMILIES.italic, color = "#ffffff", tracking = 8, shadow = null, maxWidth = 1400 } = {}) {
  const graphemes = renderer.segment(String(text ?? ""));
  if (graphemes.length === 0) return 0;

  let size = fontSize;
  let gap = tracking;
  const measureGraphemes = async (sz, tr) => {
    const ws = [];
    for (const g of graphemes) {
      const m = await renderer.measure(ctx, g, { fontSize: sz, weight, italic, primaryFamily });
      ws.push(m.width);
    }
    const tot = ws.reduce((a, b) => a + b, 0) + Math.max(0, ws.length - 1) * tr;
    return { ws, tot };
  };

  let { ws, tot } = await measureGraphemes(size, gap);
  while (tot > maxWidth && size > 18) {
    size -= 2;
    gap = Math.max(2, Math.round(gap * 0.9));
    ({ ws, tot } = await measureGraphemes(size, gap));
  }

  let curX = cx - tot / 2;
  const fillStyle = resolveCanvasPaint(ctx, color, { x: curX, y: y - size / 2, w: Math.max(80, tot), h: size }, "#ffffff");

  ctx.save();
  if (shadow) {
    ctx.shadowColor = shadow.color;
    ctx.shadowBlur = shadow.blur || 12;
  }
  for (let i = 0; i < graphemes.length; i++) {
    await renderer.drawText(ctx, graphemes[i], {
      x: curX,
      y,
      fontSize: size,
      weight,
      italic,
      primaryFamily,
      fillStyle,
      align: "left",
      baseline: "middle",
    });
    curX += ws[i] + gap;
  }
  ctx.restore();
  return tot;
}

/** Draws a 3D faceted golden 5-point star icon matching the EXP header emblem. */
function drawFacetedGoldStar(ctx, cx, cy, outerR, pal = deriveThemePalette("gold", "gold")) {
  ctx.save();
  ctx.translate(cx, cy);

  const innerR = outerR * 0.44;
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }

  // Outer ambient glow
  ctx.save();
  ctx.shadowColor = `rgba(${pal.rgb}, 0.85)`;
  ctx.shadowBlur = 26;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < 10; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fillStyle = pal.deep;
  ctx.fill();
  ctx.restore();

  // Alternating bevel facets for crisp 3D metallic sheen
  for (let i = 0; i < 10; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % 10];
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(p1[0], p1[1]);
    ctx.lineTo(p2[0], p2[1]);
    ctx.closePath();
    ctx.fillStyle = i % 2 === 0 ? pal.light : pal.deep;
    ctx.fill();
  }

  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < 10; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.strokeStyle = pal.lightest;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws the chamfered hexagonal golden `Lv. <level>` badge with flanking
 * golden accent chevrons, auto-sized and font-fitted for `"1"`, `"10"`,
 * `"999"`, `"1k"`, `"9.9k"`, `"999k"`, `"1M"`, etc.
 */
function drawHexLevelBadge(ctx, cx, cy, levelValue, maxTotalWidth = 470, pal = deriveThemePalette("gold", "gold")) {
  const levelStr = formatCompactLevel(levelValue);
  const prefixStr = "Lv. ";

  // Dynamically fit font sizes so badge + flanking dashes ALWAYS stay inside maxTotalWidth
  let numSize = 84;
  let preSize = 54;
  if (levelStr.length >= 4) {
    numSize = 72;
    preSize = 48;
  } else if (levelStr.length === 3) {
    numSize = 78;
    preSize = 50;
  }

  const maxBadgeW = maxTotalWidth - 84; // reserve 42px on each side for flanking accent dashes
  let preW = 0;
  let numW = 0;
  while (numSize >= 46) {
    ctx.font = `italic 800 ${preSize}px ${SANS_STACK}`;
    preW = ctx.measureText(prefixStr).width;
    ctx.font = `italic 900 ${numSize}px ${SANS_STACK}`;
    numW = ctx.measureText(levelStr).width;
    if (preW + numW + 96 <= maxBadgeW) break;
    numSize -= 4;
    preSize = Math.max(34, Math.round(numSize * 0.64));
  }

  const badgeW = Math.max(276, Math.min(maxBadgeW, Math.ceil(preW + numW + 102)));
  const badgeH = 114;
  const bevel = 34;
  const x = cx - badgeW / 2;
  const y = cy - badgeH / 2;

  const traceHex = () => {
    ctx.beginPath();
    ctx.moveTo(x + bevel, y);
    ctx.lineTo(x + badgeW - bevel, y);
    ctx.lineTo(x + badgeW, cy);
    ctx.lineTo(x + badgeW - bevel, y + badgeH);
    ctx.lineTo(x + bevel, y + badgeH);
    ctx.lineTo(x, cy);
    ctx.closePath();
  };

  // Outer golden glow + dark obsidian fill
  ctx.save();
  ctx.shadowColor = "rgba(245, 158, 11, 0.65)";
  ctx.shadowBlur = 28;
  traceHex();
  const bgGrad = ctx.createLinearGradient(x, y, x, y + badgeH);
  bgGrad.addColorStop(0, "rgba(18, 16, 12, 0.92)");
  bgGrad.addColorStop(1, "rgba(8, 8, 12, 0.94)");
  ctx.fillStyle = bgGrad;
  ctx.fill();
  ctx.restore();

  // Glowing golden hexagonal border
  ctx.save();
  const borderGrad = ctx.createLinearGradient(x, y, x + badgeW, y + badgeH);
  borderGrad.addColorStop(0, pal.light);
  borderGrad.addColorStop(0.45, pal.primary);
  borderGrad.addColorStop(1, "#ea580c");
  ctx.shadowColor = `rgba(${pal.rgb}, 0.85)`;
  ctx.shadowBlur = 16;
  ctx.strokeStyle = borderGrad;
  ctx.lineWidth = 6.5;
  ctx.lineJoin = "miter";
  traceHex();
  ctx.stroke();
  ctx.restore();

  // Bottom center bright specular glint on the gold frame
  ctx.save();
  const glintGrad = ctx.createLinearGradient(cx - 70, y + badgeH, cx + 70, y + badgeH);
  glintGrad.addColorStop(0, "rgba(254, 249, 195, 0)");
  glintGrad.addColorStop(0.5, "rgba(255, 255, 255, 0.95)");
  glintGrad.addColorStop(1, "rgba(254, 249, 195, 0)");
  ctx.strokeStyle = glintGrad;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx - 66, y + badgeH);
  ctx.lineTo(cx + 66, y + badgeH);
  ctx.stroke();
  ctx.restore();

  // Flanking angled golden energy dashes on left & right sides
  const drawSideDashes = (side) => {
    ctx.save();
    ctx.shadowColor = pal.deep;
    ctx.shadowBlur = 14;
    ctx.fillStyle = pal.primary;
    const bx = side < 0 ? x - 18 : x + badgeW + 18;
    const s = side;

    // Upper dash
    ctx.beginPath();
    ctx.moveTo(bx, cy - 6);
    ctx.lineTo(bx + s * 28, cy - 30);
    ctx.lineTo(bx + s * 28, cy - 16);
    ctx.lineTo(bx + s * 4, cy - 2);
    ctx.closePath();
    ctx.fill();

    // Lower dash
    ctx.beginPath();
    ctx.moveTo(bx, cy + 12);
    ctx.lineTo(bx + s * 24, cy + 28);
    ctx.lineTo(bx + s * 24, cy + 40);
    ctx.lineTo(bx + s * 2, cy + 20);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  drawSideDashes(-1);
  drawSideDashes(1);

  // Render centered "Lv. <level>" text
  ctx.save();
  const totalTextW = preW + numW;
  const textStartX = cx - totalTextW / 2 - 4;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";

  // "Lv." in crisp bold italic white
  ctx.font = `italic 800 ${preSize}px ${SANS_STACK}`;
  ctx.fillStyle = "#ffffff";
  ctx.fillText(prefixStr, textStartX, cy + 6);

  // Level number in radiant gold gradient
  ctx.font = `italic 900 ${numSize}px ${SANS_STACK}`;
  const numGrad = ctx.createLinearGradient(0, cy - numSize / 2, 0, cy + numSize / 2);
  numGrad.addColorStop(0, pal.lightest);
  numGrad.addColorStop(0.45, pal.primary);
  numGrad.addColorStop(1, pal.deep);
  ctx.shadowColor = "rgba(245, 158, 11, 0.65)";
  ctx.shadowBlur = 14;
  ctx.fillStyle = numGrad;
  ctx.fillText(levelStr, textStartX + preW, cy + 2);
  ctx.restore();
}

/**
 * Generates the dedicated golden Level-Up announcement thumbnail using `night_city.png`,
 * dry-brush `LEVEL UP` lettering, chamfered golden `Lv. X` badge (length-safe from `1`..`999`
 * and `1k`+), compact EXP ratio, and `services/renderer` (`UnicodeRenderer`) for usernames.
 *
 * Supports both the modern object signature and the legacy positional signature
 * `(avatar, currentExp, requiredExp)` for backward compatibility.
 *
 * @param {Object|string|Buffer} input
 * @returns {Promise<Buffer>} PNG buffer.
 */
async function renderLevelUpV1(opts = {}) {
  ensureBundledFontsRegistered();
  const {
    avatar = null,
    avatarType = "person",
    username = "User",
    usernameFont,
    userNameFont,
    usernameColor,
    userNameColor,
    level = 1,
    currentExp,
    currentPoints,
    requiredExp,
    requirePoints,
    pointsName = "EXP",
    title = "LEVEL UP",
    titleFont,
    titleColor = null,
    subtitle = "CONGRATULATIONS!",
    subtitleFont,
    subtitleColor = "#f8fafc",
    bottomText = "KEEP GOING!",
    bottomTextFont,
    bottomTextColor = null,
    themeColor = "gold",
    background = null,
    quality = "4k",
  } = opts;

  const pal = deriveThemePalette(themeColor, "gold");
  const safeCurrentExp = Number(currentPoints ?? currentExp ?? 0);
  const safeRequiredExp = Math.max(1, Number(requirePoints ?? requiredExp ?? 100));
  const cleanPointsName = String(pointsName || "EXP").trim() || "EXP";

  const resolvedUserFont = resolveFontFamily(usernameFont ?? userNameFont ?? opts.font, "SF-Pro");
  const resolvedSubFont = resolveFontFamily(subtitleFont ?? opts.font, RANKUP_FONT_FAMILIES.italic);
  const resolvedBottomFont = resolveFontFamily(bottomTextFont ?? opts.font, RANKUP_FONT_FAMILIES.italic);

  const q = resolveScaledDimensions(LOGICAL_W, LOGICAL_H, quality, { maxPixels: opts.maxPixels });
  const scale = q.scale, outW = q.width, outH = q.height;
  const fontStatus = await ensureRankUpFonts();
  const [renderer, nightCity, loadedAvatar] = await Promise.all([
    getSharedRenderer({ ensureFonts: true, ensureApple: true, emojiFamily: opts.emojiFamily, emojiFallbackOrder: opts.emojiFallbackOrder, localEmojiDir: opts.localEmojiDir }),
    loadMediaImage(background, { fallbackPath: DEFAULT_BG_PATH }),
    loadMediaImage(avatar),
  ]);
  const avatarImg = loadedAvatar || createDefaultAvatarCanvas(512, { type: avatarType });
  if (fontStatus?.downloadedAny) renderer.fontResolver.refresh();

  const canvas = createCanvas(outW, outH);
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);

  // ── 1. Base Background: night_city.png + cinematic grading ──
  const bgScale = Math.max(LOGICAL_W / nightCity.width, LOGICAL_H / nightCity.height);
  const dw = nightCity.width * bgScale;
  const dh = nightCity.height * bgScale;
  ctx.drawImage(nightCity, (LOGICAL_W - dw) / 2, (LOGICAL_H - dh) / 2, dw, dh);

  const wash = ctx.createLinearGradient(0, 0, 0, LOGICAL_H);
  wash.addColorStop(0, "rgba(8, 16, 48, 0.62)");
  wash.addColorStop(0.45, "rgba(6, 10, 26, 0.58)");
  wash.addColorStop(0.75, "rgba(5, 6, 12, 0.78)");
  wash.addColorStop(1, "rgba(4, 4, 8, 0.90)");
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

  // Theme radial aura behind crown & hero title
  const crownAura = ctx.createRadialGradient(LOGICAL_W / 2, 160, 20, LOGICAL_W / 2, 160, 480);
  crownAura.addColorStop(0, `rgba(${pal.rgb}, 0.30)`);
  crownAura.addColorStop(0.55, `rgba(${pal.deepRgb}, 0.10)`);
  crownAura.addColorStop(1, `rgba(${pal.deepRgb}, 0)`);
  ctx.fillStyle = crownAura;
  ctx.fillRect(0, 0, LOGICAL_W, 640);

  // Theme misty energy clouds at bottom-left & bottom-right corners
  const blSmoke = ctx.createRadialGradient(80, 1030, 30, 140, 990, 420);
  blSmoke.addColorStop(0, `rgba(${pal.deepRgb}, 0.52)`);
  blSmoke.addColorStop(0.45, `rgba(${pal.deepRgb}, 0.18)`);
  blSmoke.addColorStop(1, `rgba(${pal.deepRgb}, 0)`);
  ctx.fillStyle = blSmoke;
  ctx.fillRect(0, 560, 620, 520);

  const brSmoke = ctx.createRadialGradient(1840, 1030, 30, 1780, 990, 440);
  brSmoke.addColorStop(0, `rgba(${pal.rgb}, 0.58)`);
  brSmoke.addColorStop(0.45, `rgba(${pal.deepRgb}, 0.22)`);
  brSmoke.addColorStop(1, `rgba(${pal.deepRgb}, 0)`);
  ctx.fillStyle = brSmoke;
  ctx.fillRect(1280, 560, 640, 520);

  // Diagonal theme energy streaks in lower corners
  const drawStreak = (x1, y1, x2, y2, w, alpha) => {
    ctx.save();
    const g = ctx.createLinearGradient(x1, y1, x2, y2);
    g.addColorStop(0, `rgba(${pal.rgb}, ${alpha})`);
    g.addColorStop(0.55, `rgba(${pal.deepRgb}, ${alpha * 0.8})`);
    g.addColorStop(1, `rgba(${pal.deepRgb}, 0)`);
    ctx.strokeStyle = g;
    ctx.lineWidth = w;
    ctx.lineCap = "round";
    ctx.shadowColor = pal.deep;
    ctx.shadowBlur = 22;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  };
  drawStreak(-20, 1020, 260, 760, 14, 0.88);
  drawStreak(45, 1070, 220, 910, 6, 0.55);
  drawStreak(1940, 1020, 1660, 760, 14, 0.88);
  drawStreak(1875, 1070, 1700, 910, 6, 0.55);

  // Twinkling floating embers & 4-point sparkles
  const rand = mulberry32(2026999);
  for (let i = 0; i < 65; i++) {
    const px = 40 + rand() * (LOGICAL_W - 80);
    const py = 40 + rand() * (LOGICAL_H - 80);
    const r = 1.6 + rand() * 4.5;
    ctx.save();
    ctx.globalAlpha = 0.25 + rand() * 0.65;
    ctx.shadowColor = pal.deep;
    ctx.shadowBlur = 10;
    ctx.fillStyle = rand() > 0.4 ? pal.light : pal.deep;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  drawFourPointStar(ctx, 270, 390, 26, pal.light, 0.95, pal.deep);
  drawFourPointStar(ctx, 1620, 185, 22, pal.light, 0.9, pal.deep);
  drawFourPointStar(ctx, 1610, 385, 18, pal.bright, 0.88, pal.deep);
  drawFourPointStar(ctx, 140, 560, 18, pal.bright, 0.8, pal.deep);
  drawFourPointStar(ctx, 1805, 580, 20, pal.light, 0.85, pal.deep);
  drawFourPointStar(ctx, 1745, 430, 14, "#ffffff", 0.78, pal.deep);

  // ── 2. Top-Center Radiant Theme Crown & Side Triple Chevrons ──
  drawGoldCrown(ctx, LOGICAL_W / 2, 134, 1.12, 0, { withRays: true, pal });
  drawGoldChevrons(ctx, 214, 290, pal);
  drawGoldChevrons(ctx, LOGICAL_W - 214, 290, pal);

  // ── 3. Hero Dry-Brush Title (customizable `title`, `titleFont`, `titleColor`) ──
  await drawGoldDryBrushHeroTitle(ctx, renderer, { title, titleFont, titleColor, pal });

  // ── 4. Subtitle (`— CONGRATULATIONS! —`, customizable `subtitle`, `subtitleFont`, `subtitleColor`) ──
  const cleanSub = String(subtitle ?? "").trim();
  const drawSideRule = (xStart, xEnd, y, rgb = "248, 250, 252") => {
    ctx.save();
    const g = ctx.createLinearGradient(xStart, y, xEnd, y);
    g.addColorStop(0, `rgba(${rgb}, 0)`);
    g.addColorStop(0.5, `rgba(${rgb}, 0.72)`);
    g.addColorStop(1, `rgba(${rgb}, 0)`);
    ctx.strokeStyle = g;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(xStart, y);
    ctx.lineTo(xEnd, y);
    ctx.stroke();
    ctx.restore();
  };

  if (cleanSub) {
    const subY = 508;
    const subW = await drawTrackedText(ctx, renderer, cleanSub, LOGICAL_W / 2, subY, {
      fontSize: 38,
      weight: 600,
      italic: true,
      primaryFamily: resolvedSubFont,
      color: subtitleColor || "#f8fafc",
      tracking: 12,
      shadow: { color: "rgba(0, 0, 0, 0.85)", blur: 10 },
      maxWidth: 1280,
    });
    drawSideRule(LOGICAL_W / 2 - subW / 2 - 220, LOGICAL_W / 2 - subW / 2 - 36, subY);
    drawSideRule(LOGICAL_W / 2 + subW / 2 + 36, LOGICAL_W / 2 + subW / 2 + 220, subY);
  }

  // ── 5. Lower Open Stage: Avatar | Username + Lv. Badge | Divider | Star Points ──
  const avCx = 338;
  const avCy = 768;
  const avR = 172;

  const avGlow = ctx.createRadialGradient(avCx, avCy, avR * 0.75, avCx, avCy, avR + 75);
  avGlow.addColorStop(0, `rgba(${pal.rgb}, 0.36)`);
  avGlow.addColorStop(0.6, `rgba(${pal.deepRgb}, 0.14)`);
  avGlow.addColorStop(1, `rgba(${pal.deepRgb}, 0)`);
  ctx.fillStyle = avGlow;
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR + 75, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.shadowColor = pal.deep;
  ctx.shadowBlur = 22;
  ctx.strokeStyle = `rgba(${pal.rgb}, 0.85)`;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR + 18, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  const safeUsername = String(username || "User").trim() || "User";
  ctx.save();
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  const s = Math.max((avR * 2) / avatarImg.width, (avR * 2) / avatarImg.height);
  ctx.drawImage(avatarImg, avCx - (avatarImg.width * s) / 2, avCy - (avatarImg.height * s) / 2, avatarImg.width * s, avatarImg.height * s);
  ctx.restore();

  ctx.save();
  const avRing = ctx.createLinearGradient(avCx - avR, avCy - avR, avCx + avR, avCy + avR);
  avRing.addColorStop(0, pal.lightest);
  avRing.addColorStop(0.5, pal.primary);
  avRing.addColorStop(1, pal.deep);
  ctx.shadowColor = pal.primary;
  ctx.shadowBlur = 20;
  ctx.strokeStyle = avRing;
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR + 2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  drawGoldCrown(ctx, avCx - 64, avCy - avR - 36, 0.56, -0.26, { withDashes: true, pal });

  // 5b. Middle Column — Username (customizable font/color) + Hexagonal `Lv. X` Badge
  const midCx = 795;
  const midMaxW = 460;
  let nameFontSize = 76;
  if (safeUsername.length > 9) nameFontSize = 64;
  if (safeUsername.length > 13) nameFontSize = 54;
  if (safeUsername.length > 18) nameFontSize = 44;

  const nameFill = resolveCanvasPaint(
    ctx,
    usernameColor ?? userNameColor ?? "#ffffff",
    { x: midCx - midMaxW / 2, y: 694 - nameFontSize, w: midMaxW, h: nameFontSize },
    "#ffffff",
  );
  await renderer.drawText(ctx, safeUsername, {
    x: midCx,
    y: 694,
    fontSize: nameFontSize,
    weight: 800,
    primaryFamily: resolvedUserFont,
    fillStyle: nameFill,
    align: "center",
    baseline: "alphabetic",
    maxWidth: midMaxW,
  });

  drawHexLevelBadge(ctx, midCx, 816, level, midMaxW, pal);

  // 5c. Center Vertical Theme Divider
  const divX = 1098;
  ctx.save();
  const divGrad = ctx.createLinearGradient(divX, 634, divX, 908);
  divGrad.addColorStop(0, `rgba(${pal.rgb}, 0)`);
  divGrad.addColorStop(0.25, pal.bright);
  divGrad.addColorStop(0.75, pal.deep);
  divGrad.addColorStop(1, `rgba(${pal.deepRgb}, 0)`);
  ctx.shadowColor = pal.deep;
  ctx.shadowBlur = 12;
  ctx.strokeStyle = divGrad;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(divX, 634);
  ctx.lineTo(divX, 908);
  ctx.stroke();
  ctx.restore();

  // 5d. Right Column — 3D Star + `pointsName` | Compact Points Ratio | `— bottomText —`
  const rightCx = 1456;
  const rightMaxW = 570;

  // Top row: Star + `pointsName` (rendered via renderer!)
  const starR = 46;
  const starGap = 24;
  let ptsSize = 62;
  let ptsM = await renderer.measure(ctx, cleanPointsName, { fontSize: ptsSize, weight: 800, italic: true, primaryFamily: RANKUP_FONT_FAMILIES.bold });
  while (ptsM.width > rightMaxW - starR * 2 - starGap && ptsSize > 32) {
    ptsSize -= 4;
    ptsM = await renderer.measure(ctx, cleanPointsName, { fontSize: ptsSize, weight: 800, italic: true, primaryFamily: RANKUP_FONT_FAMILIES.bold });
  }
  const topGroupW = starR * 2 + starGap + ptsM.width;
  const topLeftX = rightCx - topGroupW / 2;

  drawFacetedGoldStar(ctx, topLeftX + starR, 678, starR, pal);

  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.7)";
  ctx.shadowBlur = 12;
  await renderer.drawText(ctx, cleanPointsName, {
    x: topLeftX + starR * 2 + starGap,
    y: 682,
    fontSize: ptsSize,
    weight: 800,
    italic: true,
    primaryFamily: RANKUP_FONT_FAMILIES.bold,
    fillStyle: "#ffffff",
    align: "left",
    baseline: "middle",
    maxWidth: rightMaxW - starR * 2 - starGap,
  });
  ctx.restore();

  // Middle row: Compact Points Ratio
  const currExpStr = formatCompactMetric(safeCurrentExp);
  const sepAndNeedStr = ` / ${formatCompactMetric(safeRequiredExp)}`;

  ctx.save();
  let currSize = 96;
  let needSize = 78;
  let cw = 0;
  let nw = 0;
  while (currSize >= 48) {
    ctx.font = `italic 900 ${currSize}px ${SANS_STACK}`;
    cw = ctx.measureText(currExpStr).width;
    ctx.font = `italic 800 ${needSize}px ${SANS_STACK}`;
    nw = ctx.measureText(sepAndNeedStr).width;
    if (cw + nw <= rightMaxW) break;
    currSize -= 4;
    needSize = Math.max(38, Math.round(currSize * 0.81));
  }

  const pairStartX = rightCx - (cw + nw) / 2;
  const pairY = 816;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";

  ctx.font = `italic 900 ${currSize}px ${SANS_STACK}`;
  const expNumGrad = ctx.createLinearGradient(0, pairY - currSize, 0, pairY);
  expNumGrad.addColorStop(0, pal.lightest);
  expNumGrad.addColorStop(0.5, pal.primary);
  expNumGrad.addColorStop(1, pal.deep);
  ctx.shadowColor = `rgba(${pal.deepRgb}, 0.55)`;
  ctx.shadowBlur = 16;
  ctx.fillStyle = expNumGrad;
  ctx.fillText(currExpStr, pairStartX, pairY);

  ctx.shadowColor = "rgba(0, 0, 0, 0.65)";
  ctx.shadowBlur = 10;
  ctx.font = `italic 800 ${needSize}px ${SANS_STACK}`;
  ctx.fillStyle = "#ffffff";
  ctx.fillText(sepAndNeedStr, pairStartX + cw, pairY - 3);
  ctx.restore();

  // Bottom row: `— KEEP GOING! —` (customizable `bottomText`, `bottomTextFont`, `bottomTextColor`)
  const cleanBottom = String(bottomText ?? "").trim();
  if (cleanBottom) {
    const kgY = 890;
    const kgW = await drawTrackedText(ctx, renderer, cleanBottom, rightCx, kgY, {
      fontSize: 28,
      weight: 700,
      italic: true,
      primaryFamily: resolvedBottomFont,
      color: bottomTextColor || pal.primary,
      tracking: 8,
      shadow: { color: `rgba(${pal.deepRgb}, 0.55)`, blur: 12 },
      maxWidth: 460,
    });
    drawSideRule(rightCx - kgW / 2 - 110, rightCx - kgW / 2 - 24, kgY, pal.rgb);
    drawSideRule(rightCx + kgW / 2 + 24, rightCx + kgW / 2 + 110, kgY, pal.rgb);
  }

  await drawWatermark(ctx, renderer, LOGICAL_W, LOGICAL_H, opts.watermark, { defaultEnabled: true });
  return canvas;
}

export const levelUp = createGenerator({
  name: "levelUp",
  aliases: ["levelUpThumbnail"],
  category: "cards",
  description: "Customizable Level-Up celebration card with dry-brush hero typography, multi-shade theme palettes, level badge & points display.",
  defaultVersion: "1",
  versionsMap: { "1": renderLevelUpV1 },
  defaults: {
    title: "LEVEL UP",
    subtitle: "CONGRATULATIONS!",
    username: "User",
    level: 1,
    currentExp: 0,
    requiredExp: 100,
    pointsName: "EXP",
    bottomText: "KEEP GOING!",
    themeColor: "gold",
    avatarType: "person",
    quality: "4k",
  },
  schema: {
    title: { type: "string" },
    titleFont: { type: "string" },
    titleColor: {},
    subtitle: { type: "string" },
    subtitleFont: { type: "string" },
    subtitleColor: {},
    username: { type: "string" },
    usernameFont: { type: "string" },
    usernameColor: {},
    level: { type: "number", min: 0 },
    currentExp: { type: "number", min: 0 },
    requiredExp: { type: "number", min: 1 },
    pointsName: { type: "string" },
    bottomText: { type: "string" },
    bottomTextFont: { type: "string" },
    bottomTextColor: {},
    themeColor: {},
    avatar: {},
    avatarType: { enum: ["person", "group", "channel"] },
    background: {},
  },
});
export const levelUpThumbnail = levelUp;
