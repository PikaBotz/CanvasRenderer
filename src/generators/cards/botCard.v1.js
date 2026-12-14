import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { createGenerator } from "../../core/builder.js";
import { BUNDLED_DEFAULTS_DIR } from "../../core/paths.js";
import { resolveScaledDimensions, QUALITY_PRESETS } from "../../core/quality.js";
import { loadMediaImage, createDefaultAvatarCanvas } from "../../core/media.js";
import { drawWatermark } from "../../core/watermark.js";
import { resolveCanvasPaint } from "../../core/paint.js";
import { getSharedRenderer, ensureBundledFontsRegistered, resolveFontFamily } from "../../renderer/index.js";

const DEFAULT_BG_PATH = path.join(BUNDLED_DEFAULTS_DIR, "night_city.png");
const SANS = '"SF-Pro", "SF Pro", "Noto Sans", "Inter", "Segoe UI", "DejaVu Sans", sans-serif';
const LOGICAL_W = 1920;
const LOGICAL_H = 1080;

export const BOT_CARD_QUALITIES = QUALITY_PRESETS;

const DEFAULT_FEATURES = Object.freeze([
  { id: "leveling", label: "Leveling" },
  { id: "groups",   label: "Group Management" },
  { id: "ai",       label: "AI" },
  { id: "tools",    label: "Tools" },
  { id: "dl",       label: "Downloaders" },
]);


function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Draws the sculpted double-tier glass card path matching the reference design:
 * a crisp upper box for the Bot Name that smoothly widens at the lower tier for
 * the subtitle.
 */
function sculptedCardPath(ctx, x, y, w, h, upperInset = 24, rTop = 44, rBot = 54) {
  const ux = x + upperInset;
  const uw = w - upperInset * 2;
  const midY = y + h * 0.57;

  ctx.beginPath();
  ctx.moveTo(ux + rTop, y);
  ctx.lineTo(ux + uw - rTop, y);
  ctx.quadraticCurveTo(ux + uw, y, ux + uw, y + rTop);
  ctx.lineTo(ux + uw, midY - 22);
  ctx.bezierCurveTo(ux + uw, midY + 4, x + w, midY - 2, x + w, midY + 34);
  ctx.lineTo(x + w, y + h - rBot);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rBot, y + h);
  ctx.lineTo(x + rBot, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rBot);
  ctx.lineTo(x, midY + 34);
  ctx.bezierCurveTo(x, midY - 2, ux, midY + 4, ux, midY - 22);
  ctx.lineTo(ux, y + rTop);
  ctx.quadraticCurveTo(ux, y, ux + rTop, y);
  ctx.closePath();
}

/**
 * Pure layout calculator for the auto-adjusting Identity Glass Card and
 * Version/Mode Pill so glass bounds dynamically wrap measured text widths
 * and never collide with the avatar ring or canvas edges.
 */
export function computeBotCardLayout({
  nameWidth = 520,
  subtitleWidth = 680,
  versionWidth = 540,
} = {}) {
  const avatarCx = 440;
  const avatarCy = 308;
  const avatarR = 224;

  const panelLeftBound = 724;
  const panelRightBound = LOGICAL_W - 76;
  const maxCardW = panelRightBound - panelLeftBound; // 1120px
  const minCardW = 680;
  const panelCenterX = Math.round((panelLeftBound + panelRightBound) / 2); // 1284

  const desiredUpperW = Math.ceil(nameWidth + 148);
  const desiredLowerW = Math.ceil(subtitleWidth + 128);
  const cardW = Math.max(minCardW, Math.min(maxCardW, Math.max(desiredUpperW, desiredLowerW)));
  const cardX = Math.max(panelLeftBound, Math.min(panelRightBound - cardW, Math.round(panelCenterX - cardW / 2)));
  const cardY = 148;
  const cardH = 290;

  const maxVerW = Math.min(cardW - 36, 940);
  const minVerW = 480;
  const verW = Math.max(minVerW, Math.min(maxVerW, Math.ceil(versionWidth + 112)));
  const verH = 82;
  const verX = Math.round(cardX + cardW / 2 - verW / 2);
  const verY = cardY + cardH + 2;

  return {
    avatar: { cx: avatarCx, cy: avatarCy, r: avatarR },
    card: {
      x: cardX,
      y: cardY,
      w: cardW,
      h: cardH,
      centerX: Math.round(cardX + cardW / 2),
      maxNameTextW: maxCardW - 156,
      maxSubTextW: maxCardW - 128,
    },
    versionPill: {
      x: verX,
      y: verY,
      w: verW,
      h: verH,
      centerX: Math.round(verX + verW / 2),
      maxTextW: maxVerW - 96,
    },
    banner: {
      x: 56,
      y: 632,
      w: LOGICAL_W - 112,
      h: 238,
    },
    pillsY: 942,
    pillsH: 78,
  };
}

function drawLensFlare(ctx, x, y, radius = 64, color = "#e9d5ff", alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = "lighter";

  // Soft bloom
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, "rgba(255, 255, 255, 0.95)");
  g.addColorStop(0.22, color);
  g.addColorStop(0.55, "rgba(168, 85, 247, 0.25)");
  g.addColorStop(1, "rgba(168, 85, 247, 0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();

  // Horizontal anamorphic streak
  const streakW = radius * 2.5;
  const sg = ctx.createLinearGradient(x - streakW, y, x + streakW, y);
  sg.addColorStop(0, "rgba(255, 255, 255, 0)");
  sg.addColorStop(0.45, "rgba(233, 213, 255, 0.65)");
  sg.addColorStop(0.5, "rgba(255, 255, 255, 1)");
  sg.addColorStop(0.55, "rgba(233, 213, 255, 0.65)");
  sg.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = sg;
  ctx.beginPath();
  ctx.ellipse(x, y, streakW, Math.max(2.2, radius * 0.055), 0, 0, Math.PI * 2);
  ctx.fill();

  // Vertical crisp glint spike
  const spikeH = radius * 0.85;
  const vg = ctx.createLinearGradient(x, y - spikeH, x, y + spikeH);
  vg.addColorStop(0, "rgba(255, 255, 255, 0)");
  vg.addColorStop(0.5, "rgba(255, 255, 255, 0.9)");
  vg.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = vg;
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(1.8, radius * 0.045), spikeH, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawSakuraPetal(ctx, x, y, size, angle, alpha = 0.85, colorA = "#f5d0fe", colorB = "#c084fc") {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.globalAlpha = alpha;

  const grad = ctx.createLinearGradient(0, -size, 0, size);
  grad.addColorStop(0, colorA);
  grad.addColorStop(0.6, colorB);
  grad.addColorStop(1, "#7e22ce");
  ctx.fillStyle = grad;

  ctx.beginPath();
  ctx.moveTo(0, size * 0.9);
  ctx.bezierCurveTo(-size * 0.72, size * 0.35, -size * 0.78, -size * 0.65, -size * 0.14, -size * 0.88);
  ctx.lineTo(0, -size * 0.62);
  ctx.lineTo(size * 0.14, -size * 0.88);
  ctx.bezierCurveTo(size * 0.78, -size * 0.65, size * 0.72, size * 0.35, 0, size * 0.9);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawSakuraBlossom(ctx, cx, cy, radius, rotation = 0, alpha = 0.78) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotation);
  ctx.globalAlpha = alpha;

  for (let p = 0; p < 5; p++) {
    const a = (p * Math.PI * 2) / 5;
    ctx.save();
    ctx.rotate(a);
    const grad = ctx.createRadialGradient(0, -radius * 0.15, 2, 0, -radius * 0.55, radius);
    grad.addColorStop(0, "#fdf4ff");
    grad.addColorStop(0.45, "#f0abfc");
    grad.addColorStop(1, "#9333ea");
    ctx.fillStyle = grad;

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-radius * 0.44, -radius * 0.25, -radius * 0.48, -radius * 0.92, -radius * 0.09, -radius);
    ctx.lineTo(0, -radius * 0.82);
    ctx.lineTo(radius * 0.09, -radius);
    ctx.bezierCurveTo(radius * 0.48, -radius * 0.92, radius * 0.44, -radius * 0.25, 0, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Soft golden-pink center pistil
  const cg = ctx.createRadialGradient(0, 0, 1, 0, 0, radius * 0.26);
  cg.addColorStop(0, "#fef08a");
  cg.addColorStop(0.55, "#f472b6");
  cg.addColorStop(1, "rgba(192, 132, 252, 0)");
  ctx.fillStyle = cg;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.26, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawCrownVector(ctx, cx, cy, w, h, { outlineOnly = false, tilt = 0 } = {}) {
  ctx.save();
  ctx.translate(cx, cy);
  if (tilt) ctx.rotate(tilt);

  ctx.shadowColor = "rgba(216, 180, 254, 0.9)";
  ctx.shadowBlur = 16;

  ctx.beginPath();
  ctx.moveTo(-w * 0.42, h * 0.42);
  ctx.lineTo(-w * 0.5, -h * 0.22);
  ctx.lineTo(-w * 0.18, h * 0.08);
  ctx.lineTo(0, -h * 0.42);
  ctx.lineTo(w * 0.18, h * 0.08);
  ctx.lineTo(w * 0.5, -h * 0.22);
  ctx.lineTo(w * 0.42, h * 0.42);
  ctx.closePath();

  if (outlineOnly) {
    ctx.lineWidth = 4.5;
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
  } else {
    const cg = ctx.createLinearGradient(0, -h * 0.45, 0, h * 0.45);
    cg.addColorStop(0, "#ffffff");
    cg.addColorStop(1, "#e9d5ff");
    ctx.fillStyle = cg;
    ctx.fill();
  }

  // Crown jewel tips
  ctx.fillStyle = "#ffffff";
  for (const [jx, jy] of [[-w * 0.5, -h * 0.28], [0, -h * 0.5], [w * 0.5, -h * 0.28]]) {
    ctx.beginPath();
    ctx.arc(jx, jy, outlineOnly ? 5.2 : 4.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Crown base band
  if (!outlineOnly) {
    roundRectPath(ctx, -w * 0.44, h * 0.50, w * 0.88, h * 0.15, 4);
    ctx.fill();
  }

  ctx.restore();
}

function drawNeonHeart(ctx, cx, cy, size) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(0.14);

  const pathHeart = () => {
    ctx.beginPath();
    ctx.moveTo(0, size * 0.46);
    ctx.bezierCurveTo(-size * 0.56, size * 0.08, -size * 0.62, -size * 0.46, -size * 0.24, -size * 0.48);
    ctx.bezierCurveTo(-size * 0.04, -size * 0.48, 0, -size * 0.22, 0, -size * 0.16);
    ctx.bezierCurveTo(0, -size * 0.22, size * 0.06, -size * 0.50, size * 0.28, -size * 0.46);
    ctx.bezierCurveTo(size * 0.64, -size * 0.40, size * 0.52, size * 0.12, -size * 0.04, size * 0.52);
  };

  // Outer purple neon bloom
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.shadowColor = "#c084fc";
  ctx.shadowBlur = 24;
  ctx.lineWidth = 8.5;
  ctx.strokeStyle = "rgba(192, 132, 252, 0.85)";
  pathHeart();
  ctx.stroke();
  ctx.restore();

  // Crisp bright lavender-white core stroke
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.shadowColor = "#ffffff";
  ctx.shadowBlur = 8;
  ctx.lineWidth = 4.2;
  ctx.strokeStyle = "#fdf4ff";
  pathHeart();
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

function drawFeatureIcon(ctx, id, cx, cy, size) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = "#ddd6fe";
  ctx.strokeStyle = "#ddd6fe";
  ctx.shadowColor = "rgba(192, 132, 252, 0.7)";
  ctx.shadowBlur = 10;

  if (id === "leveling") {
    const bw = size * 0.22;
    const gap = size * 0.12;
    const heights = [size * 0.42, size * 0.68, size * 0.94];
    const baseY = size * 0.46;
    heights.forEach((bh, idx) => {
      const bx = -size * 0.45 + idx * (bw + gap);
      roundRectPath(ctx, bx, baseY - bh, bw, bh, 3);
      ctx.fill();
    });
  } else if (id === "groups") {
    // Back person
    ctx.beginPath();
    ctx.arc(size * 0.22, -size * 0.20, size * 0.17, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(size * 0.22, size * 0.36, size * 0.28, Math.PI * 1.05, Math.PI * 1.95);
    ctx.fill();
    // Front person
    ctx.fillStyle = "#f3e8ff";
    ctx.beginPath();
    ctx.arc(-size * 0.14, -size * 0.24, size * 0.20, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-size * 0.14, size * 0.40, size * 0.34, Math.PI * 1.04, Math.PI * 1.96);
    ctx.fill();
  } else if (id === "ai") {
    // Crisp 4-point AI sparkle star
    const rOuter = size * 0.50;
    const rInner = size * 0.14;
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const rad = k % 2 === 0 ? rOuter : rInner;
      const a = (k * Math.PI) / 4 - Math.PI / 2;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else if (id === "tools") {
    ctx.lineCap = "round";
    ctx.lineWidth = size * 0.14;
    // Crossed wrench & screwdriver silhouette
    ctx.beginPath();
    ctx.moveTo(-size * 0.34, -size * 0.34);
    ctx.lineTo(size * 0.34, size * 0.34);
    ctx.moveTo(size * 0.32, -size * 0.32);
    ctx.lineTo(-size * 0.32, size * 0.32);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-size * 0.32, -size * 0.32, size * 0.16, 0.3, Math.PI * 1.85);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(size * 0.32, size * 0.32, size * 0.14, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === "dl") {
    // Cloud silhouette
    ctx.beginPath();
    ctx.arc(-size * 0.24, size * 0.08, size * 0.24, Math.PI * 0.5, Math.PI * 1.5);
    ctx.arc(-size * 0.04, -size * 0.14, size * 0.27, Math.PI, Math.PI * 2);
    ctx.arc(size * 0.24, size * 0.08, size * 0.24, Math.PI * 1.5, Math.PI * 0.5);
    ctx.closePath();
    ctx.fill();
    // Download arrow cutout
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#161133";
    ctx.fillRect(-size * 0.07, -size * 0.14, size * 0.14, size * 0.24);
    ctx.beginPath();
    ctx.moveTo(-size * 0.20, size * 0.06);
    ctx.lineTo(size * 0.20, size * 0.06);
    ctx.lineTo(0, size * 0.28);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

const loadImageSafe = (src, fallbackPath = null) => loadMediaImage(src, { fallbackPath });

/**
 * Renders the glassmorphic Bot/App Showcase Card (`botCard` v1).
 */
async function renderBotCardV1(opts = {}) {
  ensureBundledFontsRegistered();
  const {
    botName = "PikaBotz",
    botNameFont,
    botNameColor,
    subtitle = "A multiplatform multipurpose plugins bot.",
    subtitleFont,
    subtitleColor,
    subtitleOpacity = 1,
    botVersion,
    version = "1.0.0",
    modeLabel = "",
    headline = "THANKS FOR ADDING ME!",
    headlineFont,
    headlineColor,
    pills,
    pillsFont,
    pillsColor,
    pillsOpacity = 1,
    avatar = null,
    avatarType = "person",
    bg = null,
    background = null,
    quality = "4k",
  } = opts;

  const displayVersion = botVersion ?? version ?? "1.0.0";
  const resolvedNameFont = resolveFontFamily(botNameFont ?? opts.font, "SF-Pro");
  const resolvedSubFont = resolveFontFamily(subtitleFont ?? opts.font, "SF-Pro");
  const resolvedHeadlineFont = resolveFontFamily(headlineFont ?? opts.font, "SF-Pro");
  const resolvedPillsFont = resolveFontFamily(pillsFont ?? opts.font, "SF-Pro");

  const safeSubOpacity = Math.max(0, Math.min(1, Number.isFinite(Number(subtitleOpacity)) ? Number(subtitleOpacity) : 1));
  const safePillsOpacity = Math.max(0, Math.min(1, Number.isFinite(Number(pillsOpacity)) ? Number(pillsOpacity) : 1));

  // Normalize bottom feature pills:
  // - If `pills` is omitted/null -> use the 5 default feature pills with built-in vector icons
  // - If `pills` array is provided -> use `{ title, icon? }` entries (no icon when `icon` omitted)
  const useDefaultPills = !Array.isArray(pills);
  const rawPillItems = useDefaultPills
    ? DEFAULT_FEATURES.map((f) => ({ title: f.label, _builtinIconId: f.id, icon: null }))
    : pills.map((item) => {
        if (typeof item === "string") return { title: item, icon: null, _builtinIconId: null };
        if (!item || typeof item !== "object") return { title: "", icon: null, _builtinIconId: null };
        return {
          title: String(item.title ?? item.label ?? "").trim(),
          icon: item.icon ?? null,
          _builtinIconId: null,
        };
      }).filter((p) => p.title.length > 0);

  const q = resolveScaledDimensions(LOGICAL_W, LOGICAL_H, quality, { maxPixels: opts.maxPixels });
  const [renderer, bgImg, loadedAvatar, loadedPillIcons] = await Promise.all([
    getSharedRenderer({
      ensureFonts: true,
      ensureApple: true,
      emojiFamily: opts.emojiFamily,
      emojiFallbackOrder: opts.emojiFallbackOrder,
      localEmojiDir: opts.localEmojiDir,
    }),
    loadImageSafe(background ?? bg, DEFAULT_BG_PATH),
    loadImageSafe(avatar),
    Promise.all(rawPillItems.map((p) => (p.icon ? loadImageSafe(p.icon) : Promise.resolve(null)))),
  ]);
  const avatarImg = loadedAvatar || createDefaultAvatarCanvas(512, { type: avatarType });

  const canvas = createCanvas(q.width, q.height);
  const ctx = canvas.getContext("2d");
  ctx.scale(q.scale, q.scale);

  // ── 1) Prepare Base Backdrop (night_city.png + Violet-Indigo Cinema Grade) ──
  const bgCanvas = createCanvas(LOGICAL_W, LOGICAL_H);
  const bctx = bgCanvas.getContext("2d");

  if (bgImg) {
    const coverScale = Math.max(LOGICAL_W / bgImg.width, LOGICAL_H / bgImg.height);
    const dw = bgImg.width * coverScale;
    const dh = bgImg.height * coverScale;
    const dx = (LOGICAL_W - dw) / 2;
    const dy = (LOGICAL_H - dh) / 2;
    bctx.imageSmoothingEnabled = true;
    bctx.drawImage(bgImg, dx, dy, dw, dh);
  } else {
    const fb = bctx.createLinearGradient(0, 0, 0, LOGICAL_H);
    fb.addColorStop(0, "#0b0824");
    fb.addColorStop(1, "#18103d");
    bctx.fillStyle = fb;
    bctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
  }

  // Violet-indigo cinematic color grade
  const skyGrade = bctx.createLinearGradient(0, 0, 0, LOGICAL_H);
  skyGrade.addColorStop(0, "rgba(13, 9, 44, 0.74)");
  skyGrade.addColorStop(0.45, "rgba(22, 12, 58, 0.44)");
  skyGrade.addColorStop(0.75, "rgba(14, 10, 42, 0.56)");
  skyGrade.addColorStop(1, "rgba(9, 6, 30, 0.78)");
  bctx.fillStyle = skyGrade;
  bctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

  // Ambient purple skyline & avatar blooms
  for (const [gx, gy, gr, col] of [
    [440, 310, 520, "rgba(139, 92, 246, 0.34)"],
    [1720, 260, 440, "rgba(124, 58, 237, 0.28)"],
    [960, 1020, 620, "rgba(147, 51, 234, 0.30)"],
    [180, 960, 380, "rgba(192, 132, 252, 0.22)"],
    [1820, 960, 380, "rgba(192, 132, 252, 0.24)"],
  ]) {
    const g = bctx.createRadialGradient(gx, gy, 10, gx, gy, gr);
    g.addColorStop(0, col);
    g.addColorStop(1, "rgba(0, 0, 0, 0)");
    bctx.fillStyle = g;
    bctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
  }

  // Subtle water-reflection purple ripples at bottom
  bctx.save();
  for (let i = 0; i < 18; i++) {
    const ry = 890 + i * 11;
    const rw = 160 + ((i * 97) % 340);
    const rx = 560 + ((i * 211) % 720);
    const rg = bctx.createLinearGradient(rx, ry, rx + rw, ry);
    rg.addColorStop(0, "rgba(168, 85, 247, 0)");
    rg.addColorStop(0.5, `rgba(192, 132, 252, ${0.14 - (i % 4) * 0.025})`);
    rg.addColorStop(1, "rgba(168, 85, 247, 0)");
    bctx.fillStyle = rg;
    bctx.fillRect(rx, ry, rw, 3.5);
  }
  bctx.restore();

  // Subtle twinkling night-sky stars
  const stars = [
    [88, 230, 3.2], [186, 174, 2.2], [682, 128, 2.8], [860, 88, 2.4],
    [1490, 96, 2.6], [1645, 165, 3.0], [1830, 310, 2.5], [142, 470, 2.2],
    [740, 560, 2.6], [1570, 540, 2.4], [1160, 105, 2.0], [312, 578, 2.2],
  ];
  for (const [sx, sy, sr] of stars) {
    bctx.save();
    bctx.fillStyle = "#f5f3ff";
    bctx.shadowColor = "#c084fc";
    bctx.shadowBlur = 10;
    bctx.beginPath();
    bctx.arc(sx, sy, sr, 0, Math.PI * 2);
    bctx.fill();
    bctx.restore();
  }

  // 1/4-scale offscreen frosted-glass blur
  const blurW = Math.round(LOGICAL_W / 4);
  const blurH = Math.round(LOGICAL_H / 4);
  const blurCanvas = createCanvas(blurW, blurH);
  const blctx = blurCanvas.getContext("2d");
  blctx.imageSmoothingEnabled = true;
  blctx.filter = "blur(4px) saturate(1.25)";
  blctx.drawImage(bgCanvas, 0, 0, blurW, blurH);
  blctx.filter = "none";

  ctx.drawImage(bgCanvas, 0, 0);

  // ── 2) Corner Sakura Blossom Clusters & Drifting Petals ──
  const bgBlossoms = [
    [26, 22, 62, 0.2, 0.72], [118, 44, 52, 0.7, 0.68], [64, 114, 48, 1.3, 0.62],
    [188, 18, 44, 0.4, 0.56], [16, 186, 44, 0.9, 0.52],
    [22, 595, 50, 0.3, 0.46], [82, 650, 42, 1.1, 0.40],
    [34, 1035, 64, 0.5, 0.72], [122, 1062, 52, 1.2, 0.62], [18, 955, 44, 0.8, 0.55],
    [1878, 1030, 68, 0.4, 0.76], [1786, 1066, 56, 1.1, 0.66],
    [1892, 932, 52, 0.9, 0.64], [1710, 1078, 44, 0.2, 0.52],
  ];
  const sakuraCanvas = createCanvas(LOGICAL_W / 2, LOGICAL_H / 2);
  const sctx = sakuraCanvas.getContext("2d");
  sctx.scale(0.5, 0.5);
  sctx.filter = "blur(1.25px)";
  for (const [bx, by, br, rot, a] of bgBlossoms) {
    drawSakuraBlossom(sctx, bx, by, br, rot, a);
  }
  sctx.filter = "none";
  ctx.drawImage(sakuraCanvas, 0, 0, LOGICAL_W, LOGICAL_H);

  const driftingPetals = [
    [1854, 62, 24, 0.75, 0.82],
    [1825, 198, 16, 1.15, 0.74],
    [1886, 368, 15, -0.55, 0.68],
    [62, 344, 15, -0.42, 0.85],
    [162, 134, 11, 0.52, 0.65],
    [1690, 86, 12, -0.9, 0.60],
    [1625, 920, 14, 0.8, 0.62],
    [215, 935, 13, -0.6, 0.58],
  ];
  for (const [px, py, ps, rot, a] of driftingPetals) {
    drawSakuraPetal(ctx, px, py, ps, rot, a);
  }

  // ── 3) Measure Dynamic Texts & Compute Auto-Adjusting Glass Geometry ──
  const cleanName = String(botName || "PikaBotz").trim() || "PikaBotz";
  const cleanSub = String(subtitle ?? "").trim();
  const cleanVer = `v${String(displayVersion || "1.0.0").replace(/^v/i, "")}`;
  // If `modeLabel` is omitted or empty, do NOT render any mode label!
  const cleanMode = modeLabel !== undefined && modeLabel !== null ? String(modeLabel).trim() : "";
  const hasMode = cleanMode.length > 0;

  const probe = computeBotCardLayout();
  let nameFontSize = 122;
  let finalName = cleanName;
  let nameMetrics = await renderer.measure(ctx, finalName, {
    fontSize: nameFontSize,
    weight: 800,
    italic: true,
    primaryFamily: resolvedNameFont,
  });

  while (nameMetrics.width > probe.card.maxNameTextW && nameFontSize > 76) {
    nameFontSize -= 4;
    nameMetrics = await renderer.measure(ctx, finalName, {
      fontSize: nameFontSize,
      weight: 800,
      italic: true,
      primaryFamily: resolvedNameFont,
    });
  }
  if (nameMetrics.width > probe.card.maxNameTextW) {
    finalName = await renderer.truncate(ctx, finalName, probe.card.maxNameTextW, {
      fontSize: nameFontSize,
      weight: 800,
      italic: true,
      primaryFamily: resolvedNameFont,
      ellipsis: "...",
    });
    nameMetrics = await renderer.measure(ctx, finalName, {
      fontSize: nameFontSize,
      weight: 800,
      italic: true,
      primaryFamily: resolvedNameFont,
    });
  }

  let subFontSize = 44;
  let finalSub = cleanSub;
  let subMetrics = finalSub
    ? await renderer.measure(ctx, finalSub, {
        fontSize: subFontSize,
        weight: 400,
        italic: true,
        primaryFamily: resolvedSubFont,
      })
    : { width: 0 };

  while (finalSub && subMetrics.width > probe.card.maxSubTextW && subFontSize > 32) {
    subFontSize -= 2;
    subMetrics = await renderer.measure(ctx, finalSub, {
      fontSize: subFontSize,
      weight: 400,
      italic: true,
      primaryFamily: resolvedSubFont,
    });
  }
  if (finalSub && subMetrics.width > probe.card.maxSubTextW) {
    finalSub = await renderer.truncate(ctx, finalSub, probe.card.maxSubTextW, {
      fontSize: subFontSize,
      weight: 400,
      italic: true,
      primaryFamily: resolvedSubFont,
      ellipsis: "...",
    });
    subMetrics = await renderer.measure(ctx, finalSub, {
      fontSize: subFontSize,
      weight: 400,
      italic: true,
      primaryFamily: resolvedSubFont,
    });
  }

  // Measure version pill parts ("version:  " + "v1.0.0" + optional "  (pro⚡)")
  const verLabelFontSize = 36;
  const verValFontSize = 46;
  const verLabelText = "version:";
  const mVerLabel = await renderer.measure(ctx, verLabelText, {
    fontSize: verLabelFontSize,
    weight: 400,
    italic: true,
    primaryFamily: "SF-Pro",
  });
  const mVerNum = await renderer.measure(ctx, cleanVer, {
    fontSize: verValFontSize,
    weight: 700,
    italic: true,
    primaryFamily: "SF-Pro",
  });
  let finalMode = cleanMode;
  let mVerMode = hasMode
    ? await renderer.measure(ctx, finalMode, {
        fontSize: verValFontSize - 2,
        weight: 500,
        italic: true,
        primaryFamily: "SF-Pro",
      })
    : { width: 0 };

  const verGap1 = 30;
  const verGap2 = hasMode ? 18 : 0;
  let totalVerWidth = mVerLabel.width + verGap1 + mVerNum.width + verGap2 + mVerMode.width;
  if (hasMode && totalVerWidth > probe.versionPill.maxTextW) {
    const availModeW = Math.max(80, probe.versionPill.maxTextW - mVerLabel.width - verGap1 - mVerNum.width - verGap2);
    finalMode = await renderer.truncate(ctx, finalMode, availModeW, {
      fontSize: verValFontSize - 2,
      weight: 500,
      italic: true,
      primaryFamily: "SF-Pro",
      ellipsis: "...",
    });
    mVerMode = await renderer.measure(ctx, finalMode, {
      fontSize: verValFontSize - 2,
      weight: 500,
      italic: true,
      primaryFamily: "SF-Pro",
    });
    totalVerWidth = mVerLabel.width + verGap1 + mVerNum.width + verGap2 + mVerMode.width;
  }

  const layout = computeBotCardLayout({
    nameWidth: nameMetrics.width,
    subtitleWidth: subMetrics.width,
    versionWidth: totalVerWidth,
  });

  // ── 4) Avatar + Neon Concentric Rings + Tilted Orbital Arc + Tilted Crown ──
  const { cx: avCx, cy: avCy, r: avR } = layout.avatar;

  ctx.save();
  ctx.translate(avCx, avCy);
  ctx.rotate(-0.46);
  ctx.shadowColor = "#a855f7";
  ctx.shadowBlur = 20;
  ctx.lineWidth = 5;
  const backOrbGrad = ctx.createLinearGradient(-340, 0, 340, 0);
  backOrbGrad.addColorStop(0, "rgba(192, 132, 252, 0.35)");
  backOrbGrad.addColorStop(0.5, "rgba(233, 213, 255, 0.85)");
  backOrbGrad.addColorStop(1, "rgba(168, 85, 247, 0.5)");
  ctx.strokeStyle = backOrbGrad;
  ctx.beginPath();
  ctx.ellipse(0, 0, 336, 110, 0, Math.PI, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.shadowColor = "#a855f7";
  ctx.shadowBlur = 22;
  ctx.lineWidth = 4;
  const outerRingGrad = ctx.createLinearGradient(avCx - avR, avCy - avR, avCx + avR, avCy + avR);
  outerRingGrad.addColorStop(0, "#ffffff");
  outerRingGrad.addColorStop(0.4, "#c084fc");
  outerRingGrad.addColorStop(0.8, "#7c3aed");
  outerRingGrad.addColorStop(1, "#e9d5ff");
  ctx.strokeStyle = outerRingGrad;
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR + 24, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  if (avatarImg) {
    const s = Math.max((avR * 2) / avatarImg.width, (avR * 2) / avatarImg.height);
    const dw = avatarImg.width * s;
    const dh = avatarImg.height * s;
    ctx.drawImage(avatarImg, avCx - dw / 2, avCy - dh / 2, dw, dh);
  } else {
    const avFallback = ctx.createLinearGradient(avCx - avR, avCy - avR, avCx + avR, avCy + avR);
    avFallback.addColorStop(0, "#312e81");
    avFallback.addColorStop(1, "#1e1b4b");
    ctx.fillStyle = avFallback;
    ctx.fillRect(avCx - avR, avCy - avR, avR * 2, avR * 2);
  }

  const rim = ctx.createRadialGradient(avCx, avCy, avR * 0.72, avCx, avCy, avR);
  rim.addColorStop(0, "rgba(0, 0, 0, 0)");
  rim.addColorStop(1, "rgba(30, 12, 66, 0.42)");
  ctx.fillStyle = rim;
  ctx.fillRect(avCx - avR, avCy - avR, avR * 2, avR * 2);
  ctx.restore();

  ctx.save();
  ctx.shadowColor = "#d8b4fe";
  ctx.shadowBlur = 24;
  ctx.lineWidth = 7.5;
  const innerRingGrad = ctx.createLinearGradient(avCx - avR, avCy - avR, avCx + avR, avCy + avR);
  innerRingGrad.addColorStop(0, "#ffffff");
  innerRingGrad.addColorStop(0.35, "#f0abfc");
  innerRingGrad.addColorStop(0.7, "#a855f7");
  innerRingGrad.addColorStop(1, "#ffffff");
  ctx.strokeStyle = innerRingGrad;
  ctx.beginPath();
  ctx.arc(avCx, avCy, avR + 4, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.translate(avCx, avCy);
  ctx.rotate(-0.46);
  ctx.shadowColor = "#e9d5ff";
  ctx.shadowBlur = 18;
  ctx.lineWidth = 5.5;
  const frontOrbGrad = ctx.createLinearGradient(-340, 0, 340, 0);
  frontOrbGrad.addColorStop(0, "#ffffff");
  frontOrbGrad.addColorStop(0.35, "#e9d5ff");
  frontOrbGrad.addColorStop(0.75, "rgba(192, 132, 252, 0.72)");
  frontOrbGrad.addColorStop(1, "#ffffff");
  ctx.strokeStyle = frontOrbGrad;
  ctx.beginPath();
  ctx.ellipse(0, 0, 336, 110, 0, 0.08, Math.PI - 0.08);
  ctx.stroke();
  ctx.restore();

  drawLensFlare(ctx, avCx - avR * 0.85, avCy - avR * 0.46, 52, "#f0abfc", 0.95);
  drawLensFlare(ctx, avCx + 275, avCy - 118, 42, "#d8b4fe", 0.85);
  drawCrownVector(ctx, avCx - 168, avCy - avR - 14, 92, 62, { outlineOnly: true, tilt: -0.42 });

  // ── 5) Auto-Adjusted Frosted-Glass Identity Card (Bot Name + Subtitle) ──
  const { x: cardX, y: cardY, w: cardW, h: cardH, centerX: cardCx } = layout.card;

  ctx.save();
  sculptedCardPath(ctx, cardX, cardY, cardW, cardH);
  ctx.clip();
  ctx.drawImage(blurCanvas, 0, 0, LOGICAL_W, LOGICAL_H);

  const cardTint = ctx.createLinearGradient(cardX, cardY, cardX, cardY + cardH);
  cardTint.addColorStop(0, "rgba(14, 11, 40, 0.56)");
  cardTint.addColorStop(0.55, "rgba(22, 15, 56, 0.46)");
  cardTint.addColorStop(1, "rgba(38, 24, 82, 0.52)");
  ctx.fillStyle = cardTint;
  ctx.fillRect(cardX, cardY, cardW, cardH);

  const sheen = ctx.createLinearGradient(cardX, cardY, cardX, cardY + 95);
  sheen.addColorStop(0, "rgba(255, 255, 255, 0.14)");
  sheen.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(cardX, cardY, cardW, 95);
  ctx.restore();

  ctx.save();
  sculptedCardPath(ctx, cardX, cardY, cardW, cardH);
  ctx.shadowColor = "rgba(192, 132, 252, 0.72)";
  ctx.shadowBlur = 16;
  ctx.lineWidth = 2.6;
  const cardBorderGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
  cardBorderGrad.addColorStop(0, "rgba(233, 213, 255, 0.78)");
  cardBorderGrad.addColorStop(0.5, "rgba(168, 85, 247, 0.58)");
  cardBorderGrad.addColorStop(1, "rgba(233, 213, 255, 0.82)");
  ctx.strokeStyle = cardBorderGrad;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.fillStyle = "rgba(14, 10, 42, 0.92)";
  ctx.fillRect(cardCx - 66, cardY - 12, 132, 24);
  ctx.restore();
  drawCrownVector(ctx, cardCx, cardY - 4, 78, 52, { outlineOnly: false });

  // Bot Name (customizable `botNameFont` & `botNameColor`, default metallic lavender gradient)
  const nameY = finalSub ? cardY + 132 : cardY + 158;
  let nameFill;
  if (botNameColor) {
    nameFill = resolveCanvasPaint(
      ctx,
      botNameColor,
      { x: cardCx - nameMetrics.width / 2, y: nameY - nameFontSize * 0.55, w: Math.max(80, nameMetrics.width), h: nameFontSize * 1.1 },
      "#ffffff",
    );
  } else {
    const nameGrad = ctx.createLinearGradient(0, nameY - nameFontSize * 0.55, 0, nameY + nameFontSize * 0.55);
    nameGrad.addColorStop(0, "#ffffff");
    nameGrad.addColorStop(0.52, "#f5f3ff");
    nameGrad.addColorStop(1, "#d8b4fe");
    nameFill = nameGrad;
  }

  ctx.save();
  ctx.shadowColor = "rgba(15, 7, 40, 0.85)";
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  await renderer.drawText(ctx, finalName, {
    x: cardCx,
    y: nameY,
    fontSize: nameFontSize,
    weight: 800,
    italic: true,
    primaryFamily: resolvedNameFont,
    fillStyle: nameFill,
    align: "center",
    baseline: "middle",
  });
  ctx.restore();

  // Subtitle (customizable `subtitleFont`, `subtitleColor`, `subtitleOpacity`)
  if (finalSub && safeSubOpacity > 0) {
    const subY = cardY + 234;
    ctx.save();
    ctx.globalAlpha = safeSubOpacity;
    ctx.shadowColor = "rgba(8, 5, 26, 0.85)";
    ctx.shadowBlur = 10;
    const subFill = resolveCanvasPaint(
      ctx,
      subtitleColor ?? "#e2e8f0",
      { x: cardCx - subMetrics.width / 2, y: subY - subFontSize * 0.6, w: Math.max(80, subMetrics.width), h: subFontSize * 1.2 },
      "#e2e8f0",
    );
    await renderer.drawText(ctx, finalSub, {
      x: cardCx,
      y: subY,
      fontSize: subFontSize,
      weight: 400,
      italic: true,
      primaryFamily: resolvedSubFont,
      fillStyle: subFill,
      align: "center",
      baseline: "middle",
    });
    ctx.restore();
  }

  // ── 6) Auto-Adjusted Version & Optional Mode Glass Pill ──
  const { x: verX, y: verY, w: verW, h: verH, centerX: verCx } = layout.versionPill;
  const verR = verH / 2;

  ctx.save();
  roundRectPath(ctx, verX, verY, verW, verH, verR);
  ctx.clip();
  ctx.drawImage(blurCanvas, 0, 0, LOGICAL_W, LOGICAL_H);
  const verBg = ctx.createLinearGradient(verX, verY, verX + verW, verY + verH);
  verBg.addColorStop(0, "rgba(15, 12, 46, 0.78)");
  verBg.addColorStop(0.5, "rgba(38, 22, 84, 0.72)");
  verBg.addColorStop(1, "rgba(15, 12, 46, 0.78)");
  ctx.fillStyle = verBg;
  ctx.fillRect(verX, verY, verW, verH);
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, verX, verY, verW, verH, verR);
  ctx.shadowColor = "rgba(192, 132, 252, 0.75)";
  ctx.shadowBlur = 18;
  ctx.lineWidth = 2.6;
  const verBorder = ctx.createLinearGradient(verX, verY, verX + verW, verY);
  verBorder.addColorStop(0, "rgba(192, 132, 252, 0.65)");
  verBorder.addColorStop(0.5, "rgba(245, 208, 254, 0.95)");
  verBorder.addColorStop(1, "rgba(192, 132, 252, 0.65)");
  ctx.strokeStyle = verBorder;
  ctx.stroke();
  ctx.restore();

  drawLensFlare(ctx, verCx - 90, verY, 56, "#e879f9", 0.92);

  const verMidY = verY + verH / 2 + 2;
  let cursorX = verCx - totalVerWidth / 2;

  await renderer.drawText(ctx, verLabelText, {
    x: cursorX,
    y: verMidY,
    fontSize: verLabelFontSize,
    weight: 400,
    italic: true,
    primaryFamily: "SF-Pro",
    fillStyle: "rgba(226, 232, 240, 0.78)",
    align: "left",
    baseline: "middle",
  });
  cursorX += mVerLabel.width + verGap1;

  const verNumGrad = ctx.createLinearGradient(0, verMidY - 24, 0, verMidY + 24);
  verNumGrad.addColorStop(0, "#f5d0fe");
  verNumGrad.addColorStop(1, "#c084fc");
  await renderer.drawText(ctx, cleanVer, {
    x: cursorX,
    y: verMidY,
    fontSize: verValFontSize,
    weight: 700,
    italic: true,
    primaryFamily: "SF-Pro",
    fillStyle: verNumGrad,
    align: "left",
    baseline: "middle",
  });
  cursorX += mVerNum.width + verGap2;

  if (hasMode) {
    await renderer.drawText(ctx, finalMode, {
      x: cursorX,
      y: verMidY,
      fontSize: verValFontSize - 2,
      weight: 500,
      italic: true,
      primaryFamily: "SF-Pro",
      fillStyle: "#f8fafc",
      align: "left",
      baseline: "middle",
    });
  }

  // ── 7) Hero Frosted-Glass Banner (`THANKS FOR ADDING ME!`) ──
  const { x: banX, y: banY, w: banW, h: banH } = layout.banner;

  ctx.save();
  roundRectPath(ctx, banX, banY, banW, banH, 58);
  ctx.clip();
  ctx.drawImage(blurCanvas, 0, 0, LOGICAL_W, LOGICAL_H);

  const banTint = ctx.createLinearGradient(banX, banY, banX, banY + banH);
  banTint.addColorStop(0, "rgba(14, 12, 38, 0.72)");
  banTint.addColorStop(0.5, "rgba(8, 7, 26, 0.76)");
  banTint.addColorStop(1, "rgba(26, 16, 62, 0.74)");
  ctx.fillStyle = banTint;
  ctx.fillRect(banX, banY, banW, banH);

  const banSheen = ctx.createLinearGradient(banX, banY, banX, banY + 72);
  banSheen.addColorStop(0, "rgba(255, 255, 255, 0.12)");
  banSheen.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = banSheen;
  ctx.fillRect(banX, banY, banW, 72);
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, banX, banY, banW, banH, 58);
  ctx.shadowColor = "rgba(192, 132, 252, 0.85)";
  ctx.shadowBlur = 22;
  ctx.lineWidth = 3;
  const banBorderGrad = ctx.createLinearGradient(banX, banY, banX + banW, banY + banH);
  banBorderGrad.addColorStop(0, "rgba(233, 213, 255, 0.85)");
  banBorderGrad.addColorStop(0.35, "rgba(168, 85, 247, 0.65)");
  banBorderGrad.addColorStop(0.75, "rgba(245, 208, 254, 0.92)");
  banBorderGrad.addColorStop(1, "rgba(192, 132, 252, 0.75)");
  ctx.strokeStyle = banBorderGrad;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  const swooshGrad = ctx.createLinearGradient(banX + 260, banY + banH - 22, banX + banW - 680, banY + banH - 22);
  swooshGrad.addColorStop(0, "rgba(192, 132, 252, 0)");
  swooshGrad.addColorStop(0.45, "#e879f9");
  swooshGrad.addColorStop(0.65, "#f5d0fe");
  swooshGrad.addColorStop(1, "rgba(168, 85, 247, 0)");
  ctx.fillStyle = swooshGrad;
  ctx.shadowColor = "#e879f9";
  ctx.shadowBlur = 14;
  ctx.beginPath();
  ctx.moveTo(banX + 240, banY + banH - 12);
  ctx.quadraticCurveTo(banX + banW * 0.42, banY + banH - 44, banX + banW - 640, banY + banH - 12);
  ctx.quadraticCurveTo(banX + banW * 0.42, banY + banH - 30, banX + 240, banY + banH - 12);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.lineCap = "round";
  ctx.shadowColor = "#d8b4fe";
  ctx.shadowBlur = 14;
  ctx.strokeStyle = "#f5d0fe";
  for (const [x1, y1, x2, y2, lw] of [
    [banX + 102, banY - 52, banX + 124, banY - 14, 10],
    [banX + 54,  banY - 12, banX + 94,  banY + 12, 9],
    [banX + 34,  banY + 34, banX + 78,  banY + 42, 8],
  ]) {
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.restore();

  drawLensFlare(ctx, banX + banW * 0.74, banY, 64, "#c084fc", 0.95);
  drawLensFlare(ctx, banX + 46, banY + banH - 6, 46, "#d8b4fe", 0.78);

  // Hero banner text (customizable `headlineFont` & `headlineColor`)
  const cleanHeadline = String(headline || "THANKS FOR ADDING ME!").trim() || "THANKS FOR ADDING ME!";
  const maxHeroW = banW - 210;
  let heroSize = 128;
  let heroMeasured = await renderer.measure(ctx, cleanHeadline, {
    fontSize: heroSize,
    weight: 900,
    italic: true,
    primaryFamily: resolvedHeadlineFont,
  });
  while (heroMeasured.width > maxHeroW && heroSize > 68) {
    heroSize -= 4;
    heroMeasured = await renderer.measure(ctx, cleanHeadline, {
      fontSize: heroSize,
      weight: 900,
      italic: true,
      primaryFamily: resolvedHeadlineFont,
    });
  }

  const heroY = banY + banH * 0.48;
  ctx.save();
  ctx.shadowColor = "rgba(8, 4, 24, 0.85)";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;

  if (headlineColor) {
    const hFill = resolveCanvasPaint(
      ctx,
      headlineColor,
      { x: banX + 100, y: heroY - heroSize * 0.55, w: banW - 200, h: heroSize * 1.1 },
      "#ffffff",
    );
    await renderer.drawText(ctx, cleanHeadline, {
      x: banX + banW / 2 - 12,
      y: heroY,
      fontSize: heroSize,
      weight: 900,
      italic: true,
      primaryFamily: resolvedHeadlineFont,
      fillStyle: hFill,
      align: "center",
      baseline: "middle",
    });
  } else {
    const firstSpaceIdx = cleanHeadline.indexOf(" ");
    const partA = firstSpaceIdx > 0 ? cleanHeadline.slice(0, firstSpaceIdx + 1) : cleanHeadline;
    const partB = firstSpaceIdx > 0 ? cleanHeadline.slice(firstSpaceIdx + 1) : "";
    const mA = await renderer.measure(ctx, partA, { fontSize: heroSize, weight: 900, italic: true, primaryFamily: resolvedHeadlineFont });
    const mB = partB ? await renderer.measure(ctx, partB, { fontSize: heroSize, weight: 900, italic: true, primaryFamily: resolvedHeadlineFont }) : { width: 0 };
    const heroStartX = banX + (banW - (mA.width + mB.width)) / 2 - 12;

    const thanksGrad = ctx.createLinearGradient(0, heroY - heroSize * 0.5, 0, heroY + heroSize * 0.5);
    thanksGrad.addColorStop(0, "#ffffff");
    thanksGrad.addColorStop(0.45, "#e9d5ff");
    thanksGrad.addColorStop(1, "#c084fc");

    await renderer.drawText(ctx, partA, {
      x: heroStartX,
      y: heroY,
      fontSize: heroSize,
      weight: 900,
      italic: true,
      primaryFamily: resolvedHeadlineFont,
      fillStyle: thanksGrad,
      align: "left",
      baseline: "middle",
    });
    if (partB) {
      await renderer.drawText(ctx, partB, {
        x: heroStartX + mA.width,
        y: heroY,
        fontSize: heroSize,
        weight: 900,
        italic: true,
        primaryFamily: resolvedHeadlineFont,
        fillStyle: "#ffffff",
        align: "left",
        baseline: "middle",
      });
    }
  }
  ctx.restore();

  drawNeonHeart(ctx, banX + banW - 42, banY + banH - 58, 96);

  // ── 8) Bottom Frosted-Glass Feature Pills (`pills[]` + `pillsFont`, `pillsColor`, `pillsOpacity`) ──
  if (rawPillItems.length > 0 && safePillsOpacity > 0) {
    const pillH = layout.pillsH;
    const pillY = layout.pillsY;
    let pillGap = 28;
    const iconSize = 36;
    let pillPadX = 34;
    const pillFontSize = 32;

    const measuredPills = [];
    for (let idx = 0; idx < rawPillItems.length; idx++) {
      const item = rawPillItems[idx];
      const iconImg = loadedPillIcons[idx] || null;
      const hasIcon = Boolean(item._builtinIconId || iconImg);
      const tm = await renderer.measure(ctx, item.title, {
        fontSize: pillFontSize,
        weight: 500,
        primaryFamily: resolvedPillsFont,
      });
      const tw = Math.ceil(tm.width);
      const iconBlockW = hasIcon ? iconSize + 18 : 0;
      const pw = Math.max(hasIcon ? 178 : 132, pillPadX * 2 + iconBlockW + tw);
      measuredPills.push({
        title: item.title,
        builtinIconId: item._builtinIconId,
        iconImg,
        hasIcon,
        tw,
        pw,
      });
    }

    // Auto-compact gap/padding if many custom pills exceed safe width
    const maxTotalW = LOGICAL_W - 112;
    let totalPillsW = measuredPills.reduce((acc, p) => acc + p.pw, 0) + pillGap * (measuredPills.length - 1);
    if (totalPillsW > maxTotalW && measuredPills.length > 1) {
      const overflow = totalPillsW - maxTotalW;
      const shrinkPerPill = Math.min(22, Math.ceil(overflow / measuredPills.length));
      pillPadX = Math.max(20, pillPadX - Math.floor(shrinkPerPill / 2));
      pillGap = Math.max(14, pillGap - 8);
      for (const p of measuredPills) {
        p.pw = Math.max(100, p.pw - shrinkPerPill);
      }
      totalPillsW = measuredPills.reduce((acc, p) => acc + p.pw, 0) + pillGap * (measuredPills.length - 1);
    }

    let px = Math.round((LOGICAL_W - totalPillsW) / 2);

    ctx.save();
    ctx.globalAlpha = safePillsOpacity;

    for (const pill of measuredPills) {
      const pr = pillH / 2;

      ctx.save();
      roundRectPath(ctx, px, pillY, pill.pw, pillH, pr);
      ctx.clip();
      ctx.drawImage(blurCanvas, 0, 0, LOGICAL_W, LOGICAL_H);

      const pBg = ctx.createLinearGradient(px, pillY, px, pillY + pillH);
      pBg.addColorStop(0, "rgba(24, 17, 56, 0.72)");
      pBg.addColorStop(1, "rgba(12, 9, 34, 0.84)");
      ctx.fillStyle = pBg;
      ctx.fillRect(px, pillY, pill.pw, pillH);
      ctx.restore();

      ctx.save();
      roundRectPath(ctx, px, pillY, pill.pw, pillH, pr);
      ctx.shadowColor = "rgba(192, 132, 252, 0.65)";
      ctx.shadowBlur = 14;
      ctx.lineWidth = 2.2;
      const pBorder = ctx.createLinearGradient(px, pillY, px, pillY + pillH);
      pBorder.addColorStop(0, "rgba(233, 213, 255, 0.78)");
      pBorder.addColorStop(1, "rgba(168, 85, 247, 0.62)");
      ctx.strokeStyle = pBorder;
      ctx.stroke();
      ctx.restore();

      ctx.save();
      const bLine = ctx.createLinearGradient(px + pr, pillY + pillH - 2, px + pill.pw - pr, pillY + pillH - 2);
      bLine.addColorStop(0, "rgba(233, 213, 255, 0)");
      bLine.addColorStop(0.5, "rgba(233, 213, 255, 0.65)");
      bLine.addColorStop(1, "rgba(233, 213, 255, 0)");
      ctx.fillStyle = bLine;
      ctx.fillRect(px + pr, pillY + pillH - 3, pill.pw - pr * 2, 2.5);
      ctx.restore();

      const pillTextFill = resolveCanvasPaint(
        ctx,
        pillsColor ?? "#f8fafc",
        { x: px, y: pillY, w: pill.pw, h: pillH },
        "#f8fafc",
      );

      if (pill.hasIcon) {
        const iconCx = px + pillPadX + iconSize / 2;
        const iconCy = pillY + pillH / 2;
        if (pill.builtinIconId) {
          drawFeatureIcon(ctx, pill.builtinIconId, iconCx, iconCy, iconSize);
        } else if (pill.iconImg) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(iconCx, iconCy, iconSize / 2, 0, Math.PI * 2);
          ctx.closePath();
          ctx.clip();
          const s = Math.max(iconSize / pill.iconImg.width, iconSize / pill.iconImg.height);
          const dw = pill.iconImg.width * s;
          const dh = pill.iconImg.height * s;
          ctx.drawImage(pill.iconImg, iconCx - dw / 2, iconCy - dh / 2, dw, dh);
          ctx.restore();
        }

        await renderer.drawText(ctx, pill.title, {
          x: px + pillPadX + iconSize + 18,
          y: pillY + pillH / 2 + 1,
          fontSize: pillFontSize,
          weight: 500,
          primaryFamily: resolvedPillsFont,
          fillStyle: pillTextFill,
          align: "left",
          baseline: "middle",
        });
      } else {
        // No icon provided -> center title cleanly inside the pill!
        await renderer.drawText(ctx, pill.title, {
          x: px + pill.pw / 2,
          y: pillY + pillH / 2 + 1,
          fontSize: pillFontSize,
          weight: 500,
          primaryFamily: resolvedPillsFont,
          fillStyle: pillTextFill,
          align: "center",
          baseline: "middle",
        });
      }

      px += pill.pw + pillGap;
    }

    ctx.restore();
  }

  await drawWatermark(ctx, renderer, LOGICAL_W, LOGICAL_H, opts.watermark, { defaultEnabled: true });
  return canvas;
}

export const botCard = createGenerator({
  name: "botCard",
  aliases: ["botCardThumbnail"],
  category: "cards",
  description: "Glassmorphic bot/app showcase card with customizable typography, colors, feature pills & dynamic glass sizing.",
  defaultVersion: "1",
  versionOptionKey: "templateVersion",
  versionsMap: { "1": renderBotCardV1 },
  defaults: {
    botName: "PikaBotz",
    subtitle: "A multiplatform multipurpose plugins bot.",
    version: "1.0.0",
    modeLabel: "",
    headline: "THANKS FOR ADDING ME!",
    avatarType: "person",
    subtitleOpacity: 1,
    pillsOpacity: 1,
    quality: "4k",
  },
  schema: {
    botName: { type: "string" },
    botNameFont: { type: "string" },
    botNameColor: {},
    subtitle: { type: "string" },
    subtitleFont: { type: "string" },
    subtitleColor: {},
    subtitleOpacity: { type: "number", min: 0, max: 1 },
    version: { type: "string" },
    modeLabel: { type: "string" },
    headline: { type: "string" },
    headlineFont: { type: "string" },
    headlineColor: {},
    pills: {},
    pillsFont: { type: "string" },
    pillsColor: {},
    pillsOpacity: { type: "number", min: 0, max: 1 },
    avatar: {},
    avatarType: { enum: ["person", "group", "channel"] },
    background: {},
  },
  validate(opts) {
    if (opts.pills !== undefined && opts.pills !== null && !Array.isArray(opts.pills)) {
      return [{ field: "pills", message: "Must be an array of { title, icon? } objects." }];
    }
    return [];
  },
});
export const botCardThumbnail = botCard;
