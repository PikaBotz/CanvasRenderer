import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { createGenerator } from "../../core/builder.js";
import { BUNDLED_DEFAULTS_DIR } from "../../core/paths.js";
import { resolveScaledDimensions } from "../../core/quality.js";
import { loadMediaImage, createDefaultAvatarCanvas, roundRectPath } from "../../core/media.js";
import { drawWatermark } from "../../core/watermark.js";
import { deriveThemePalette, resolveCanvasPaint } from "../../core/paint.js";
import { getSharedRenderer, getSharedEmojiRenderer, ensureRankUpFonts, ensureBundledFontsRegistered, RANKUP_FONT_FAMILIES, resolveFontFamily } from "../../renderer/index.js";
import { getRankTheme, parseRankTier } from "./rankThemes.js";

const DEFAULT_BG_PATH = path.join(BUNDLED_DEFAULTS_DIR, "night_city.png");
const LOGICAL_W = 1920, LOGICAL_H = 1080;
const SANS_STACK =
  `"${RANKUP_FONT_FAMILIES.bold}", "SF-Pro", "SF Pro", "Noto Sans", "Segoe UI", "DejaVu Sans", sans-serif`;
const ITALIC_STACK =
  `"${RANKUP_FONT_FAMILIES.italic}", "SF-Pro", "SF Pro", "Noto Sans", "Segoe UI", sans-serif`;
const BRUSH_STACK =
  `"${RANKUP_FONT_FAMILIES.brush}", "${RANKUP_FONT_FAMILIES.brushNative}", "${RANKUP_FONT_FAMILIES.brushFallback}", "ArchivoBlack-Regular", sans-serif`;

/**
 * Formats level/tier numbers cleanly with strict length safety:
 *   1 -> "1", 10 -> "10", 999 -> "999",
 *   1000 -> "1k", 1250 -> "1.2k", 9999 -> "9.9k",
 *   10000 -> "10k", 999999 -> "999k", 1000000 -> "1M".
 */
export function formatCompactLevel(value) {
  const num = Math.max(0, Math.floor(Number(value) || 0));
  if (!Number.isFinite(num)) return "0";
  if (num < 1000) return String(num);

  const units = [
    [1e18, "Qi"],
    [1e15, "Qa"],
    [1e12, "T"],
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "k"],
  ];
  for (const [div, suffix] of units) {
    if (num >= div) {
      const scaled = num / div;
      if (scaled >= 10) {
        return `${Math.floor(scaled)}${suffix}`;
      }
      const truncated = Math.floor(scaled * 10) / 10;
      const str = Number.isInteger(truncated) ? String(truncated) : truncated.toFixed(1);
      return `${str}${suffix}`;
    }
  }
  return String(num);
}

/**
 * Formats EXP/RP metrics cleanly without overflowing fixed-width HUD slots:
 *   0..9999 -> exact integer ("680", "1000", "7500", "9999")
 *   >= 10000 -> compact ("10k", "12.5k", "1.2M")
 */
export function formatCompactMetric(value, { compactThreshold = 10_000 } = {}) {
  const num = Math.max(0, Math.floor(Number(value) || 0));
  if (!Number.isFinite(num)) return "0";
  if (num < compactThreshold) return String(num);

  const units = [
    [1e18, "Qi"],
    [1e15, "Qa"],
    [1e12, "T"],
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "k"],
  ];
  for (const [div, suffix] of units) {
    if (num >= div) {
      const scaled = num / div;
      if (scaled >= 100) return `${Math.floor(scaled)}${suffix}`;
      const truncated = Math.floor(scaled * 10) / 10;
      const str = Number.isInteger(truncated) ? String(truncated) : truncated.toFixed(1);
      return `${str}${suffix}`;
    }
  }
  return String(num);
}

/**
 * Formats a rank display label cleanly, compacting ultra tier numbers > 999
 * (e.g. "Diamond x1" -> "Diamond I", "Legends Ultra x1250" -> "Legends Ultra 1.2k").
 */
export function formatRankPillLabel(rankName = "Bronze x5") {
  const parsed = parseRankTier({ rank: rankName });
  if (parsed.tierNumber > 10) {
    return `${parsed.baseName} ${formatCompactLevel(parsed.tierNumber)}`;
  }
  return parsed.fullName;
}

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

function drawFourPointStar(ctx, cx, cy, r, color, glowAlpha = 0.85) {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = r * 1.4;
  ctx.fillStyle = color;
  ctx.beginPath();
  const inner = r * 0.22;
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? r : inner;
    const px = cx + Math.cos(angle) * rad;
    const py = cy + Math.sin(angle) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.globalAlpha = glowAlpha;
  ctx.fill();
  ctx.restore();
}

function drawNeonCrown(ctx, cx, cy, scale, angleRad, strokeColor, glowColor) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angleRad);
  ctx.scale(scale, scale);

  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  const traceCrown = () => {
    ctx.beginPath();
    ctx.moveTo(-66, 36);
    ctx.lineTo(-82, -26);
    ctx.lineTo(-32, 8);
    ctx.lineTo(0, -48);
    ctx.lineTo(32, 8);
    ctx.lineTo(82, -26);
    ctx.lineTo(66, 36);
    ctx.closePath();

    ctx.moveTo(-64, 48);
    ctx.quadraticCurveTo(0, 38, 64, 48);
  };

  ctx.save();
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = 24;
  ctx.strokeStyle = glowColor;
  ctx.lineWidth = 7.5;
  traceCrown();
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 4.2;
  traceCrown();
  ctx.stroke();

  const orbs = [
    [-82, -33, 6.2],
    [0, -56, 7.2],
    [82, -33, 6.2],
  ];
  for (const [ox, oy, or] of orbs) {
    ctx.save();
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(ox, oy, or, 0, Math.PI * 2);
    ctx.fillStyle = "#1c1033";
    ctx.fill();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

function drawSideChevrons(ctx, cx, topY, pal = deriveThemePalette("purple", "purple")) {
  const layers = [
    { dy: 0, alpha: 0.96, c1: pal.accent, c2: pal.deep, blur: 26 },
    { dy: 52, alpha: 0.62, c1: pal.bright, c2: "#7e22ce", blur: 18 },
    { dy: 104, alpha: 0.32, c1: pal.primary, c2: pal.dark, blur: 10 },
  ];

  for (const l of layers) {
    ctx.save();
    ctx.globalAlpha = l.alpha;
    ctx.shadowColor = pal.primary;
    ctx.shadowBlur = l.blur;

    const y = topY + l.dy;
    const grad = ctx.createLinearGradient(cx, y, cx, y + 66);
    grad.addColorStop(0, l.c1);
    grad.addColorStop(1, l.c2);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(cx, y);
    ctx.lineTo(cx + 50, y + 48);
    ctx.lineTo(cx + 50, y + 76);
    ctx.lineTo(cx, y + 28);
    ctx.lineTo(cx - 50, y + 76);
    ctx.lineTo(cx - 50, y + 48);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

async function drawDryBrushHeroTitle(ctx, renderer, { title = "RANK UP", titleFont, titleColor = null, pal }) {
  const offW = 1520;
  const offH = 380;
  const off = createCanvas(offW, offH);
  const octx = off.getContext("2d");
  const rand = mulberry32(3202026);

  const primaryFamily = resolveFontFamily(titleFont || "brush", RANKUP_FONT_FAMILIES.brushNative);
  const cleanTitle = String(title || "RANK UP").trim() || "RANK UP";
  const lastSpace = cleanTitle.lastIndexOf(" ");
  const hasTwoParts = !titleColor && lastSpace > 0;
  const word1 = hasTwoParts ? cleanTitle.slice(0, lastSpace) : cleanTitle;
  const word2 = hasTwoParts ? cleanTitle.slice(lastSpace + 1) : "";

  octx.save();
  octx.transform(1, -0.022, -0.035, 1, 28, 20);

  let fontSize = 250;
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
  const startX = (offW - totalW) / 2 - 14;
  const baseY = 196;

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
  octx.shadowColor = "rgba(15, 23, 42, 0.85)";
  octx.shadowBlur = 22;
  octx.shadowOffsetY = 8;
  await renderer.drawText(octx, word1, {
    x: startX,
    y: baseY,
    fontSize,
    weight: 400,
    primaryFamily,
    fillStyle: fill1,
    align: "left",
    baseline: "middle",
    maxWidth: maxHeroW,
  });
  octx.restore();

  const upX = startX + w1 + gap;
  if (hasTwoParts && word2) {
    const g2 = octx.createLinearGradient(upX, baseY - 120, upX + w2, baseY + 115);
    g2.addColorStop(0, pal.accent);
    g2.addColorStop(0.45, pal.primary);
    g2.addColorStop(1, pal.deep);

    octx.save();
    octx.shadowColor = `rgba(${pal.rgb}, 0.72)`;
    octx.shadowBlur = 32;
    await renderer.drawText(octx, word2, {
      x: upX,
      y: baseY,
      fontSize,
      weight: 400,
      primaryFamily,
      fillStyle: g2,
      align: "left",
      baseline: "middle",
    });
    octx.restore();
  }

  octx.save();
  octx.globalCompositeOperation = "source-atop";
  for (let i = 0; i < 420; i++) {
    const bx = startX - 20 + rand() * (totalW + 40);
    const by = baseY - 115 + rand() * 230;
    const len = 18 + rand() * 68;
    const thick = 0.8 + rand() * 2.2;
    octx.fillStyle = rand() > 0.45 ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 10, 30, 0.18)";
    octx.fillRect(bx, by, len, thick);
  }
  octx.restore();

  octx.save();
  octx.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 110; i++) {
    const cx = startX + rand() * totalW;
    const cy = baseY - 110 + rand() * 220;
    const len = 14 + rand() * 52;
    const h = 0.8 + rand() * 1.9;
    octx.fillStyle = `rgba(0, 0, 0, ${0.15 + rand() * 0.35})`;
    octx.fillRect(cx, cy, len, h);
  }
  octx.restore();

  octx.save();
  octx.shadowColor = pal.primary;
  octx.shadowBlur = 18;
  const slashEnd = hasTwoParts ? upX + Math.min(120, w2) : startX + totalW - 40;
  const slashGrad = octx.createLinearGradient(startX + 120, baseY + 115, slashEnd, baseY + 86);
  slashGrad.addColorStop(0, `rgba(${pal.rgb}, 0)`);
  slashGrad.addColorStop(0.25, pal.deep);
  slashGrad.addColorStop(0.7, pal.bright);
  slashGrad.addColorStop(1, `rgba(${pal.rgb}, 0)`);
  octx.fillStyle = slashGrad;
  octx.beginPath();
  octx.moveTo(startX + 120, baseY + 122);
  octx.lineTo(slashEnd - 15, baseY + 90);
  octx.lineTo(slashEnd - 7, baseY + 99);
  octx.lineTo(startX + 128, baseY + 128);
  octx.closePath();
  octx.fill();
  octx.restore();

  octx.restore();
  ctx.drawImage(off, (LOGICAL_W - offW) / 2, 134);
}

async function drawTrackedText(ctx, renderer, text, cx, y, { fontSize = 34, weight = 600, italic = true, primaryFamily = RANKUP_FONT_FAMILIES.italic, color = "#ffffff", tracking = 7, shadow = null, maxWidth = 1400 } = {}) {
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

function drawChamferedHudCard(ctx, x, y, w, h, pal = deriveThemePalette("purple", "purple")) {
  const c = 42;
  const notchW = 148;
  const notchD = 7;

  const tracePanel = () => {
    ctx.beginPath();
    ctx.moveTo(x + c, y);
    ctx.lineTo(x + w / 2 - notchW / 2 - 12, y);
    ctx.lineTo(x + w / 2 - notchW / 2, y + notchD);
    ctx.lineTo(x + w / 2 + notchW / 2, y + notchD);
    ctx.lineTo(x + w / 2 + notchW / 2 + 12, y);
    ctx.lineTo(x + w - c, y);
    ctx.lineTo(x + w, y + c);
    ctx.lineTo(x + w, y + h - c);
    ctx.lineTo(x + w - c, y + h);
    ctx.lineTo(x + w / 2 + notchW / 2 + 12, y + h);
    ctx.lineTo(x + w / 2 + notchW / 2, y + h - notchD);
    ctx.lineTo(x + w / 2 - notchW / 2, y + h - notchD);
    ctx.lineTo(x + w / 2 - notchW / 2 - 12, y + h);
    ctx.lineTo(x + c, y + h);
    ctx.lineTo(x, y + h - c);
    ctx.lineTo(x, y + c);
    ctx.closePath();
  };

  ctx.save();
  ctx.shadowColor = "rgba(139, 92, 246, 0.55)";
  ctx.shadowBlur = 42;
  tracePanel();
  const bgGrad = ctx.createLinearGradient(x, y, x + w, y + h);
  bgGrad.addColorStop(0, "rgba(14, 14, 34, 0.88)");
  bgGrad.addColorStop(0.5, "rgba(10, 12, 28, 0.90)");
  bgGrad.addColorStop(1, "rgba(16, 12, 36, 0.88)");
  ctx.fillStyle = bgGrad;
  ctx.fill();
  ctx.restore();

  ctx.save();
  tracePanel();
  ctx.clip();
  const sheen = ctx.createLinearGradient(x, y, x, y + h * 0.55);
  sheen.addColorStop(0, "rgba(196, 181, 253, 0.11)");
  sheen.addColorStop(1, "rgba(196, 181, 253, 0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, w, h * 0.55);

  const leftGlow = ctx.createRadialGradient(x + 175, y + h / 2, 10, x + 175, y + h / 2, 220);
  leftGlow.addColorStop(0, "rgba(168, 85, 247, 0.22)");
  leftGlow.addColorStop(1, "rgba(168, 85, 247, 0)");
  ctx.fillStyle = leftGlow;
  ctx.fillRect(x, y, 420, h);

  const rightGlow = ctx.createRadialGradient(x + w - 165, y + h / 2, 10, x + w - 165, y + h / 2, 210);
  rightGlow.addColorStop(0, "rgba(168, 85, 247, 0.20)");
  rightGlow.addColorStop(1, "rgba(168, 85, 247, 0)");
  ctx.fillStyle = rightGlow;
  ctx.fillRect(x + w - 400, y, 400, h);
  ctx.restore();

  ctx.save();
  const borderGrad = ctx.createLinearGradient(x, y, x + w, y + h);
  borderGrad.addColorStop(0, pal.bright);
  borderGrad.addColorStop(0.25, pal.deep);
  borderGrad.addColorStop(0.5, "#6366f1");
  borderGrad.addColorStop(0.75, "#9333ea");
  borderGrad.addColorStop(1, "#d946ef");

  ctx.shadowColor = "rgba(168, 85, 247, 0.85)";
  ctx.shadowBlur = 18;
  ctx.strokeStyle = borderGrad;
  ctx.lineWidth = 3.2;
  tracePanel();
  ctx.stroke();
  ctx.restore();
}

function drawUserSilhouetteIcon(ctx, x, y, size, pal = deriveThemePalette("purple", "purple")) {
  ctx.save();
  ctx.translate(x, y);
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, pal.bright);
  grad.addColorStop(1, pal.deep);
  ctx.fillStyle = grad;

  ctx.beginPath();
  ctx.arc(size * 0.5, size * 0.30, size * 0.24, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(size * 0.5, size * 0.94, size * 0.42, Math.PI * 1.05, Math.PI * 1.95);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawRankCrestEmblem(ctx, cx, cy, scale, theme, pal = deriveThemePalette("purple", "purple")) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  // Use derived theme palette by default so `--themeColor emerald` makes the emblem & wings emerald!
  const customTheme = Boolean(theme && theme.__custom);
  const primary = customTheme ? (theme.accent || pal.primary) : pal.primary;
  const glow = customTheme ? (theme.glowColor || pal.primary) : pal.primary;
  const barEnd = customTheme ? (theme.barEnd || pal.light) : pal.light;

  const halo = ctx.createRadialGradient(0, 0, 8, 0, 0, 118);
  halo.addColorStop(0, `rgba(${pal.rgb}, 0.48)`);
  halo.addColorStop(0.6, `rgba(${pal.deepRgb}, 0.16)`);
  halo.addColorStop(1, `rgba(${pal.rgb}, 0)`);
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, 118, 0, Math.PI * 2);
  ctx.fill();

  for (const dir of [-1, 1]) {
    ctx.save();
    ctx.scale(dir, 1);

    const wingBlades = [
      [[42, -32], [104, -56], [88, -22], [48, -10]],
      [[48, -10], [98, -16], [84, 14], [46, 14]],
      [[44, 16], [88, 22], [70, 48], [36, 36]],
    ];

    for (let i = 0; i < wingBlades.length; i++) {
      const pts = wingBlades[i];
      const wg = ctx.createLinearGradient(pts[0][0], pts[0][1], pts[1][0], pts[2][1]);
      wg.addColorStop(0, i === 0 ? pal.lightest : pal.light);
      wg.addColorStop(0.5, primary);
      wg.addColorStop(1, pal.dark);
      ctx.fillStyle = wg;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let p = 1; p < pts.length; p++) ctx.lineTo(pts[p][0], pts[p][1]);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = pal.lightest;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.save();
  const topGrad = ctx.createLinearGradient(0, -106, 0, -48);
  topGrad.addColorStop(0, "#ffffff");
  topGrad.addColorStop(0.5, barEnd);
  topGrad.addColorStop(1, primary);
  ctx.fillStyle = topGrad;
  ctx.beginPath();
  ctx.moveTo(0, -104);
  ctx.lineTo(26, -74);
  ctx.lineTo(0, -48);
  ctx.lineTo(-26, -74);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.restore();

  const shieldGrad = ctx.createLinearGradient(-64, -68, 64, 88);
  shieldGrad.addColorStop(0, "#f8fafc");
  shieldGrad.addColorStop(0.35, barEnd);
  shieldGrad.addColorStop(0.7, pal.deep);
  shieldGrad.addColorStop(1, pal.dark);

  ctx.save();
  ctx.shadowColor = glow;
  ctx.shadowBlur = 20;
  ctx.fillStyle = shieldGrad;
  ctx.beginPath();
  ctx.moveTo(0, -76);
  ctx.lineTo(62, -38);
  ctx.lineTo(54, 42);
  ctx.lineTo(0, 88);
  ctx.lineTo(-54, 42);
  ctx.lineTo(-62, -38);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = pal.bright;
  ctx.stroke();
  ctx.restore();

  const starGrad = ctx.createLinearGradient(0, -54, 0, 56);
  starGrad.addColorStop(0, "#ffffff");
  starGrad.addColorStop(0.5, pal.light);
  starGrad.addColorStop(1, pal.bright);

  const outerR = 44;
  const innerR = 18.5;
  const sy = -2;
  ctx.save();
  ctx.fillStyle = starGrad;
  ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
  ctx.shadowBlur = 8;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const sx = Math.cos(a) * r;
    const ptY = sy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(sx, ptY);
    else ctx.lineTo(sx, ptY);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.restore();
}
/**
 * Generates the dedicated cyber-purple Rank-Up announcement thumbnail using `night_city.png`,
 * whole-tier RP progress bar + circular gauge, compact length-safe numbers, and
 * `services/renderer` (`UnicodeRenderer` + `EmojiRenderer`) for usernames & emoji.
 */
async function renderRankUpV1(opts = {}) {
  ensureBundledFontsRegistered();
  const {
    avatar = null,
    avatarType = "person",
    username = "User",
    usernameFont,
    userNameFont,
    usernameColor,
    userNameColor,
    title = "RANK UP",
    titleFont,
    titleColor = null,
    subtitle = "RANK UP!   KEEP GOING!",
    subtitleFont,
    subtitleColor = "#f8fafc",
    communityText = "Community Member",
    communityTextFont,
    communityTextColor = null,
    rankName = "Bronze x5",
    rankNameFont,
    rankNameColor = "#ffffff",
    rankIcon = null,
    currentPoints,
    currentRp,
    requirePoints,
    requiredPoints,
    requiredRp,
    pointsName = "RP",
    bottomText = "YOU'RE DOING GREAT!",
    bottomTextFont,
    bottomTextColor = "#e2e8f0",
    themeColor = "purple",
    background = null,
    quality = "4k",
  } = opts;

  const pal = deriveThemePalette(themeColor, "purple");
  const safeNeed = Math.max(1, Number(requirePoints ?? requiredPoints ?? requiredRp ?? 7500));
  const safeCurr = Math.max(0, Math.min(safeNeed, Number(currentPoints ?? currentRp ?? 0)));
  const cleanPointsName = String(pointsName || "RP").trim() || "RP";

  const resolvedUserFont = resolveFontFamily(usernameFont ?? userNameFont ?? opts.font, "SF-Pro");
  const resolvedSubFont = resolveFontFamily(subtitleFont ?? opts.font, RANKUP_FONT_FAMILIES.italic);
  const resolvedCommFont = resolveFontFamily(communityTextFont ?? opts.font, RANKUP_FONT_FAMILIES.bold);
  const resolvedRankFont = resolveFontFamily(rankNameFont ?? opts.font, RANKUP_FONT_FAMILIES.bold);
  const resolvedBottomFont = resolveFontFamily(bottomTextFont ?? opts.font, RANKUP_FONT_FAMILIES.italic);

  const q = resolveScaledDimensions(LOGICAL_W, LOGICAL_H, quality, { maxPixels: opts.maxPixels });
  const scale = q.scale, outW = q.width, outH = q.height;
  const fontStatus = await ensureRankUpFonts();
  const emojiRenderer = getSharedEmojiRenderer({ emojiFamily: opts.emojiFamily, emojiFallbackOrder: opts.emojiFallbackOrder, localEmojiDir: opts.localEmojiDir });

  const [renderer, nightCity, loadedAvatar, loadedRankIcon, rocketImg] = await Promise.all([
    getSharedRenderer({ ensureFonts: true, ensureApple: true, emojiFamily: opts.emojiFamily, emojiFallbackOrder: opts.emojiFallbackOrder, localEmojiDir: opts.localEmojiDir }),
    loadMediaImage(background, { fallbackPath: DEFAULT_BG_PATH }),
    loadMediaImage(avatar),
    rankIcon ? loadMediaImage(rankIcon) : Promise.resolve(null),
    emojiRenderer ? emojiRenderer.load("🚀").catch(() => null) : Promise.resolve(null),
  ]);
  const avatarImg = loadedAvatar || createDefaultAvatarCanvas(512, { type: avatarType });
  if (fontStatus?.downloadedAny) renderer.fontResolver.refresh();

  const canvas = createCanvas(outW, outH);
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);

  const rankLabel = formatRankPillLabel(rankName);
  const theme = getRankTheme(rankName);

  const ratio = Math.max(0, Math.min(1, safeCurr / safeNeed));
  const pct = Math.round(ratio * 100);

  // ── 1. Base Background: night_city.png + cinematic grading ──
  const bgScale = Math.max(LOGICAL_W / nightCity.width, LOGICAL_H / nightCity.height);
  const dw = nightCity.width * bgScale;
  const dh = nightCity.height * bgScale;
  ctx.drawImage(nightCity, (LOGICAL_W - dw) / 2, (LOGICAL_H - dh) / 2, dw, dh);

  const wash = ctx.createLinearGradient(0, 0, 0, LOGICAL_H);
  wash.addColorStop(0, "rgba(10, 14, 42, 0.72)");
  wash.addColorStop(0.45, "rgba(7, 9, 24, 0.56)");
  wash.addColorStop(0.8, "rgba(6, 7, 18, 0.74)");
  wash.addColorStop(1, "rgba(5, 5, 14, 0.88)");
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

  const topGlow = ctx.createRadialGradient(LOGICAL_W / 2, 165, 20, LOGICAL_W / 2, 165, 520);
  topGlow.addColorStop(0, `rgba(${pal.rgb}, 0.28)`);
  topGlow.addColorStop(1, `rgba(${pal.rgb}, 0)`);
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, LOGICAL_W, 680);

  const drawCornerStreak = (x1, y1, x2, y2, width, alpha) => {
    ctx.save();
    const g = ctx.createLinearGradient(x1, y1, x2, y2);
    g.addColorStop(0, `rgba(${pal.rgb}, ${alpha})`);
    g.addColorStop(0.5, `rgba(${pal.deepRgb}, ${alpha * 0.85})`);
    g.addColorStop(1, `rgba(${pal.deepRgb}, 0)`);
    ctx.strokeStyle = g;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.shadowColor = pal.primary;
    ctx.shadowBlur = 22;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  };
  drawCornerStreak(-30, 740, 260, 470, 16, 0.75);
  drawCornerStreak(30, 810, 210, 640, 6, 0.45);
  drawCornerStreak(1950, 740, 1660, 470, 16, 0.75);
  drawCornerStreak(1890, 810, 1710, 640, 6, 0.45);

  // Twinkling starlight & sparkles
  const rand = mulberry32(2026777);
  for (let i = 0; i < 42; i++) {
    const sx = 60 + rand() * (LOGICAL_W - 120);
    const sy = 50 + rand() * (LOGICAL_H - 120);
    const r = 1.4 + rand() * 3.0;
    ctx.fillStyle = `rgba(241, 245, 249, ${0.22 + rand() * 0.55})`;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  drawFourPointStar(ctx, 185, 230, 18, pal.light, 0.9);
  drawFourPointStar(ctx, 1735, 315, 26, pal.lightest, 0.92);
  drawFourPointStar(ctx, 1790, 835, 16, pal.bright, 0.85);
  drawFourPointStar(ctx, 212, 922, 16, pal.light, 0.82);

  // ── 2. Top-Center Neon Crown & Side Chevrons ──
  drawNeonCrown(ctx, 932, 114, 1.02, -0.17, pal.bright, pal.primary);
  drawSideChevrons(ctx, 204, 290, pal);
  drawSideChevrons(ctx, LOGICAL_W - 204, 290, pal);

  // ── 3. Hero Dry-Brush Title (`title`, `titleFont`, `titleColor`) ──
  await drawDryBrushHeroTitle(ctx, renderer, { title, titleFont, titleColor, pal });

  // ── 4. Subtitle (`— RANK UP! KEEP GOING! —`, `subtitle`, `subtitleFont`, `subtitleColor`) ──
  const cleanSub = String(subtitle ?? "").trim();
  const drawSideRule = (xStart, xEnd, y) => {
    ctx.save();
    const g = ctx.createLinearGradient(xStart, y, xEnd, y);
    g.addColorStop(0, "rgba(255, 255, 255, 0)");
    g.addColorStop(0.5, "rgba(255, 255, 255, 0.65)");
    g.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.strokeStyle = g;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(xStart, y);
    ctx.lineTo(xEnd, y);
    ctx.stroke();
    ctx.restore();
  };

  if (cleanSub) {
    const subY = 492;
    const subW = await drawTrackedText(ctx, renderer, cleanSub, LOGICAL_W / 2, subY, {
      fontSize: 34,
      weight: 600,
      italic: true,
      primaryFamily: resolvedSubFont,
      color: subtitleColor || "#f8fafc",
      tracking: 8.5,
      shadow: { color: "rgba(0, 0, 0, 0.8)", blur: 10 },
      maxWidth: 1320,
    });
    drawSideRule(LOGICAL_W / 2 - subW / 2 - 150, LOGICAL_W / 2 - subW / 2 - 28, subY);
    drawSideRule(LOGICAL_W / 2 + subW / 2 + 28, LOGICAL_W / 2 + subW / 2 + 150, subY);
  }

  // ── 5. Main Frosted Glass Chamfered HUD Card (mathematically centered vertically on `cardMidY`) ──
  const cardX = 118;
  const cardY = 568;
  const cardW = 1684;
  const cardH = 304;
  const cardMidY = cardY + cardH / 2;
  drawChamferedHudCard(ctx, cardX, cardY, cardW, cardH, pal);

  // 5a. Avatar + Neon Ring + Small Crown (centered on `cardMidY`)
  const avCx = cardX + 158;
  const avCy = cardMidY;
  const avR = 114;

  const avGlow = ctx.createRadialGradient(avCx, avCy, avR * 0.7, avCx, avCy, avR + 46);
  avGlow.addColorStop(0, `rgba(${pal.rgb}, 0.42)`);
  avGlow.addColorStop(1, `rgba(${pal.rgb}, 0)`);
  ctx.fillStyle = avGlow;
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR + 46, 0, Math.PI * 2);
  ctx.fill();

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
  ctx.shadowColor = pal.bright;
  ctx.shadowBlur = 18;
  ctx.strokeStyle = pal.lightest;
  ctx.lineWidth = 6.5;
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR + 2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  drawNeonCrown(ctx, avCx - 48, avCy - avR - 14, 0.62, -0.34, "#ffffff", pal.bright);

  // 5b. Username + CommunityText (vertically centered around `cardMidY`)
  const userX = cardX + 312;
  const userMaxW = 306;
  let nameFontSize = 60;
  if (safeUsername.length > 10) nameFontSize = 50;
  if (safeUsername.length > 14) nameFontSize = 44;
  if (safeUsername.length > 19) nameFontSize = 36;

  const cleanCommunity = String(communityText ?? "").trim();
  const userNameY = cleanCommunity ? cardMidY - 26 : cardMidY;
  const userFill = resolveCanvasPaint(
    ctx,
    usernameColor ?? userNameColor ?? "#ffffff",
    { x: userX, y: userNameY - nameFontSize / 2, w: userMaxW, h: nameFontSize },
    "#ffffff",
  );
  await renderer.drawText(ctx, safeUsername, {
    x: userX,
    y: userNameY,
    fontSize: nameFontSize,
    weight: 700,
    primaryFamily: resolvedUserFont,
    fillStyle: userFill,
    maxWidth: userMaxW,
    align: "left",
    baseline: "middle",
  });

  if (cleanCommunity) {
    const commY = cardMidY + 40;
    drawUserSilhouetteIcon(ctx, userX + 2, commY - 19, 38, pal);
    const commFill = resolveCanvasPaint(
      ctx,
      communityTextColor ?? pal.softText,
      { x: userX + 52, y: commY - 18, w: Math.max(120, userMaxW - 52), h: 36 },
      pal.softText,
    );
    await renderer.drawText(ctx, cleanCommunity, {
      x: userX + 52,
      y: commY,
      fontSize: 30,
      weight: 600,
      primaryFamily: resolvedCommFont,
      fillStyle: commFill,
      align: "left",
      baseline: "middle",
      maxWidth: Math.max(120, userMaxW - 52),
      ellipsis: "…",
    });
  }

  // Symmetric vertical divider
  const divX = cardX + 638;
  const divGrad = ctx.createLinearGradient(divX, cardY + 56, divX, cardY + cardH - 56);
  divGrad.addColorStop(0, `rgba(${pal.rgb}, 0)`);
  divGrad.addColorStop(0.5, `rgba(${pal.rgb}, 0.42)`);
  divGrad.addColorStop(1, `rgba(${pal.rgb}, 0)`);
  ctx.strokeStyle = divGrad;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(divX, cardY + 56);
  ctx.lineTo(divX, cardY + cardH - 56);
  ctx.stroke();

  // 5c. Rank Emblem / Rank Icon + Rank Pill (vertically stacked & centered inside emblem column)
  const rpX = cardX + 972;
  const emblemColLeft = divX + 12;
  const emblemColRight = rpX - 16;
  const emblemCx = Math.round((emblemColLeft + emblemColRight) / 2);
  const emblemCy = cardY + 108;

  if (loadedRankIcon) {
    const iconBox = 148;
    ctx.save();
    ctx.shadowColor = `rgba(${pal.rgb}, 0.55)`;
    ctx.shadowBlur = 24;
    const sc = Math.min(iconBox / loadedRankIcon.width, iconBox / loadedRankIcon.height);
    const iw = loadedRankIcon.width * sc;
    const ih = loadedRankIcon.height * sc;
    ctx.drawImage(loadedRankIcon, emblemCx - iw / 2, emblemCy - ih / 2, iw, ih);
    ctx.restore();
  } else {
    drawRankCrestEmblem(ctx, emblemCx, emblemCy, 0.86, theme, pal);
  }

  const maxPillW = 264;
  let pillFontSize = 31;
  let pillMeasured = await renderer.measure(ctx, rankLabel, { fontSize: pillFontSize, weight: 700, primaryFamily: resolvedRankFont });
  while (pillFontSize > 20 && pillMeasured.width > maxPillW - 36) {
    pillFontSize -= 2;
    pillMeasured = await renderer.measure(ctx, rankLabel, { fontSize: pillFontSize, weight: 700, primaryFamily: resolvedRankFont });
  }
  const pillTextW = Math.ceil(pillMeasured.width);
  const pillW = Math.max(182, Math.min(maxPillW, pillTextW + 42));
  const pillH = 48;
  const pillX = emblemCx - pillW / 2;
  const pillY = cardY + 210;

  ctx.save();
  const pillGrad = ctx.createLinearGradient(pillX, pillY, pillX + pillW, pillY + pillH);
  pillGrad.addColorStop(0, pal.deep);
  pillGrad.addColorStop(0.5, pal.primary);
  pillGrad.addColorStop(1, pal.dark);
  ctx.shadowColor = `rgba(${pal.deepRgb}, 0.7)`;
  ctx.shadowBlur = 16;
  roundRectPath(ctx, pillX, pillY, pillW, pillH, 10);
  ctx.fillStyle = pillGrad;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = `rgba(${pal.rgb}, 0.62)`;
  ctx.stroke();
  ctx.restore();

  const rankTextFill = resolveCanvasPaint(
    ctx,
    rankNameColor ?? "#ffffff",
    { x: pillX, y: pillY, w: pillW, h: pillH },
    "#ffffff",
  );
  await renderer.drawText(ctx, rankLabel, {
    x: emblemCx,
    y: pillY + pillH / 2 + 1,
    fontSize: pillFontSize,
    weight: 700,
    primaryFamily: resolvedRankFont,
    fillStyle: rankTextFill,
    align: "center",
    baseline: "middle",
    maxWidth: pillW - 24,
    ellipsis: "…",
  });

  // 5d. Whole-Tier Points Counter + Neon Pill Bar — vertically centered on `cardMidY`!
  const barW = 420;
  const currStr = formatCompactMetric(safeCurr);
  const needStr = ` / ${formatCompactMetric(safeNeed)} ${cleanPointsName}`;

  let currFont = 62;
  let needFont = 40;
  let mCurr = await renderer.measure(ctx, currStr, { fontSize: currFont, weight: 800, primaryFamily: RANKUP_FONT_FAMILIES.bold });
  let mNeed = await renderer.measure(ctx, needStr, { fontSize: needFont, weight: 700, primaryFamily: RANKUP_FONT_FAMILIES.bold });
  while (currFont > 38 && mCurr.width + mNeed.width + 6 > barW) {
    currFont -= 3;
    needFont = Math.max(24, Math.round(currFont * 0.64));
    mCurr = await renderer.measure(ctx, currStr, { fontSize: currFont, weight: 800, primaryFamily: RANKUP_FONT_FAMILIES.bold });
    mNeed = await renderer.measure(ctx, needStr, { fontSize: needFont, weight: 700, primaryFamily: RANKUP_FONT_FAMILIES.bold });
  }

  const rpY = cardMidY - 12;
  await renderer.drawText(ctx, currStr, {
    x: rpX,
    y: rpY,
    fontSize: currFont,
    weight: 800,
    primaryFamily: RANKUP_FONT_FAMILIES.bold,
    fillStyle: "#ffffff",
    align: "left",
    baseline: "alphabetic",
  });
  await renderer.drawText(ctx, needStr, {
    x: rpX + mCurr.width + 4,
    y: rpY - 2,
    fontSize: needFont,
    weight: 700,
    primaryFamily: RANKUP_FONT_FAMILIES.bold,
    fillStyle: pal.softText,
    align: "left",
    baseline: "alphabetic",
    maxWidth: Math.max(80, barW - mCurr.width - 4),
  });

  const barX = rpX;
  const barY = cardMidY + 18;
  const barH = 42;

  ctx.save();
  roundRectPath(ctx, barX, barY, barW, barH, barH / 2);
  ctx.fillStyle = "rgba(15, 16, 38, 0.85)";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = `rgba(${pal.rgb}, 0.34)`;
  ctx.stroke();

  const fillW = Math.max(barH, Math.round(barW * ratio));
  if (ratio > 0) {
    const fGrad = ctx.createLinearGradient(barX, barY, barX + fillW, barY);
    fGrad.addColorStop(0, pal.deep);
    fGrad.addColorStop(0.55, pal.primary);
    fGrad.addColorStop(0.88, pal.accent);
    fGrad.addColorStop(1, pal.lightest);

    ctx.shadowColor = `rgba(${pal.rgb}, 0.85)`;
    ctx.shadowBlur = 18;
    roundRectPath(ctx, barX + 3, barY + 3, Math.min(barW - 6, fillW - 6), barH - 6, (barH - 6) / 2);
    ctx.fillStyle = fGrad;
    ctx.fill();

    ctx.shadowBlur = 0;
    const specGrad = ctx.createLinearGradient(barX, barY + 5, barX, barY + barH * 0.5);
    specGrad.addColorStop(0, "rgba(255, 255, 255, 0.42)");
    specGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
    roundRectPath(ctx, barX + 8, barY + 5, Math.max(12, Math.min(barW - 16, fillW - 16)), (barH - 10) * 0.48, 10);
    ctx.fillStyle = specGrad;
    ctx.fill();
  }
  ctx.restore();

  // 5e. Far-Right Circular Progress Ring (centered on `cardMidY`)
  const ringCx = cardX + cardW - 144;
  const ringCy = cardMidY;
  const ringR = 104;

  ctx.save();
  ctx.beginPath();
  ctx.arc(ringCx, ringCy, ringR + 22, 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(${pal.rgb}, 0.20)`;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(ringCx, ringCy, ringR, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
  ctx.lineWidth = 17;
  ctx.stroke();

  if (ratio > 0) {
    const startA = -Math.PI / 2;
    const endA = startA + Math.PI * 2 * ratio;
    const arcGrad = ctx.createLinearGradient(ringCx, ringCy - ringR, ringCx, ringCy + ringR);
    arcGrad.addColorStop(0, pal.accent);
    arcGrad.addColorStop(0.5, pal.bright);
    arcGrad.addColorStop(1, pal.light);

    ctx.shadowColor = `rgba(${pal.rgb}, 0.85)`;
    ctx.shadowBlur = 20;
    ctx.strokeStyle = arcGrad;
    ctx.lineWidth = 17;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(ringCx, ringCy, ringR, startA, endA);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  const pctFontSize = pct >= 100 ? 46 : 54;
  ctx.font = `800 ${pctFontSize}px ${SANS_STACK}`;
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(`${pct}%`, ringCx, ringCy + 3);
  ctx.restore();

  // ── 6. Bottom Footer (`— 🚀 YOU'RE DOING GREAT! —`, customizable `bottomText`, `bottomTextFont`, `bottomTextColor`) ──
  const footLabel = String(bottomText ?? "").trim();
  if (footLabel) {
    const footY = 958;
    const rocketSize = 52;
    const rocketGap = 20;
    const footTracking = 8.5;

    // Measure tracked text via renderer
    const footGraphemes = renderer.segment(footLabel);
    let footTextW = 0;
    for (const g of footGraphemes) {
      footTextW += (await renderer.measure(ctx, g, { fontSize: 31, weight: 600, italic: true, primaryFamily: resolvedBottomFont })).width;
    }
    footTextW += Math.max(0, footGraphemes.length - 1) * footTracking;
    footTextW = Math.min(1150, footTextW);

    const footGroupW = rocketSize + rocketGap + footTextW;
    const footLeftX = LOGICAL_W / 2 - footGroupW / 2;

    if (rocketImg) {
      ctx.drawImage(rocketImg, footLeftX, footY - rocketSize / 2 - 2, rocketSize, rocketSize);
    } else {
      await renderer.drawText(ctx, "🚀", {
        x: footLeftX + rocketSize / 2,
        y: footY,
        fontSize: 40,
        align: "center",
        baseline: "middle",
        fillStyle: "#ffffff",
      });
    }

    await drawTrackedText(ctx, renderer, footLabel, footLeftX + rocketSize + rocketGap + footTextW / 2, footY, {
      fontSize: 31,
      weight: 600,
      italic: true,
      primaryFamily: resolvedBottomFont,
      color: bottomTextColor || "#e2e8f0",
      tracking: footTracking,
      shadow: { color: `rgba(${pal.rgb}, 0.38)`, blur: 10 },
      maxWidth: 1150,
    });

    drawSideRule(footLeftX - 186, footLeftX - 36, footY);
    drawSideRule(footLeftX + footGroupW + 36, footLeftX + footGroupW + 186, footY);
  }

  await drawWatermark(ctx, renderer, LOGICAL_W, LOGICAL_H, opts.watermark, { defaultEnabled: true });
  return canvas;
}

export const rankUp = createGenerator({
  name: "rankUp",
  aliases: ["rankUpThumbnail"],
  category: "cards",
  description: "Customizable Rank-Up HUD card with aligned emblem/points/ring sections, multi-shade theme palettes, custom rank icons & full typography options.",
  defaultVersion: "1",
  versionsMap: { "1": renderRankUpV1 },
  defaults: {
    title: "RANK UP",
    subtitle: "RANK UP!   KEEP GOING!",
    username: "User",
    communityText: "Community Member",
    rankName: "Bronze x5",
    currentPoints: 0,
    requirePoints: 7500,
    pointsName: "RP",
    bottomText: "YOU'RE DOING GREAT!",
    themeColor: "purple",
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
    communityText: { type: "string" },
    communityTextFont: { type: "string" },
    communityTextColor: {},
    rankName: { type: "string" },
    rankNameFont: { type: "string" },
    rankNameColor: {},
    rankIcon: {},
    currentPoints: { type: "number", min: 0 },
    requirePoints: { type: "number", min: 1 },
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
export const rankUpThumbnail = rankUp;
