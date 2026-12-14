import { createCanvas } from "@napi-rs/canvas";
import { createGenerator } from "../../core/builder.js";
import { resolveScaledDimensions, QUALITY_PRESETS } from "../../core/quality.js";
import { loadMediaImage, drawDefaultPersonAvatar, drawDefaultGroupAvatar } from "../../core/media.js";
import { drawWatermark } from "../../core/watermark.js";
import { getSharedRenderer } from "../../renderer/index.js";

const SANS = '"SF-Pro", "SF Pro", "Noto Sans", "Inter", "Segoe UI", "DejaVu Sans", "Liberation Sans", sans-serif';
const LOGICAL_W = 1769;
const LOGICAL_H = 3840;
const HEADER_H = 520;
const FOOTER_H = 140;

/**
 * Resolution presets for `screenshotIMSG`.
 * All presets render the exact same 1769x3840 logical coordinate layout via
 * uniform `ctx.scale(scale, scale)` so geometry never shifts between qualities.
 */
export const IMSG_QUALITIES = QUALITY_PRESETS;

/* ─────────────────────────── Geometry Helpers ─────────────────────────── */

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = typeof r === "number"
    ? { tl: r, tr: r, br: r, bl: r }
    : { tl: r.tl || 0, tr: r.tr || 0, br: r.br || 0, bl: r.bl || 0 };
  const maxR = Math.min(w / 2, h / 2);
  const tl = Math.min(rad.tl, maxR);
  const tr = Math.min(rad.tr, maxR);
  const br = Math.min(rad.br, maxR);
  const bl = Math.min(rad.bl, maxR);

  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
  ctx.lineTo(x + bl, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - bl);
  ctx.lineTo(x, y + tl);
  ctx.quadraticCurveTo(x, y, x + tl, y);
  ctx.closePath();
}

function fillRoundedRect(ctx, x, y, w, h, r, color) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = color;
  ctx.fill();
}

/**
 * Draws an authentic bottom-left iOS incoming iMessage bubble tail seamlessly
 * merged into the bubble body (zero external PNG seams or invert halos).
 */
function drawIncomingBubbleTail(ctx, bx, by, bh, fillColor) {
  ctx.save();
  ctx.fillStyle = fillColor;
  ctx.beginPath();
  const yBottom = by + bh;
  ctx.moveTo(bx + 26, yBottom - 46);
  ctx.lineTo(bx + 26, yBottom);
  ctx.bezierCurveTo(bx + 4, yBottom, bx - 14, yBottom - 4, bx - 26, yBottom - 10);
  ctx.bezierCurveTo(bx - 12, yBottom - 20, bx, yBottom - 36, bx, yBottom - 62);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/* ───────────────────── Crisp Vector iOS Icons (Zero PNGs) ───────────────────── */

function drawSignalBars(ctx, x, y, color) {
  ctx.save();
  ctx.fillStyle = color;
  const barW = 11;
  const gap = 8;
  const heights = [20, 31, 43, 55];
  const baseY = y + 55;
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i];
    fillRoundedRect(ctx, x + i * (barW + gap), baseY - h, barW, h, 4, color);
  }
  ctx.restore();
}

function drawWifiIcon(ctx, cx, bottomY, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = "round";
  ctx.lineWidth = 8.5;
  const radii = [20, 36, 52];
  for (const r of radii) {
    ctx.beginPath();
    ctx.arc(cx, bottomY - 6, r, Math.PI * 1.24, Math.PI * 1.76);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(cx, bottomY - 6, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBatteryIcon(ctx, x, y, color, dark) {
  ctx.save();
  const bodyW = 92;
  const bodyH = 48;
  // Outer rounded shell
  roundRectPath(ctx, x, y, bodyW, bodyH, 13);
  ctx.strokeStyle = dark ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.40)";
  ctx.lineWidth = 4.5;
  ctx.stroke();

  // Inner charge bar (82% charge)
  fillRoundedRect(ctx, x + 7, y + 7, (bodyW - 14) * 0.85, bodyH - 14, 7, color);

  // Positive battery nub on right
  ctx.fillStyle = dark ? "rgba(255,255,255,0.48)" : "rgba(0,0,0,0.42)";
  ctx.beginPath();
  ctx.arc(x + bodyW + 4, y + bodyH / 2, 8, -Math.PI / 2, Math.PI / 2);
  ctx.fill();
  ctx.restore();
}

function drawBackChevron(ctx, x, cy, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 10;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(x + 28, cy - 30);
  ctx.lineTo(x, cy);
  ctx.lineTo(x + 28, cy + 30);
  ctx.stroke();
  ctx.restore();
}

function drawFaceTimeIcon(ctx, x, cy, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 6;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  // Camera body
  roundRectPath(ctx, x, cy - 26, 62, 52, 13);
  ctx.stroke();
  // Lens trapezoid on right
  ctx.beginPath();
  ctx.moveTo(x + 64, cy - 11);
  ctx.lineTo(x + 92, cy - 24);
  ctx.lineTo(x + 92, cy + 24);
  ctx.lineTo(x + 64, cy + 11);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

function drawTapbackHeart(ctx, cx, cy, size, color) {
  ctx.save();
  ctx.translate(cx, cy + size * 0.06);
  const s = size * 0.5;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, s * 0.88);
  ctx.bezierCurveTo(-s * 1.15, s * 0.15, -s * 1.15, -s * 0.82, -s * 0.48, -s * 0.82);
  ctx.bezierCurveTo(-s * 0.16, -s * 0.82, 0, -s * 0.52, 0, -s * 0.36);
  ctx.bezierCurveTo(0, -s * 0.52, s * 0.16, -s * 0.82, s * 0.48, -s * 0.82);
  ctx.bezierCurveTo(s * 1.15, -s * 0.82, s * 1.15, s * 0.15, 0, s * 0.88);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawTapbackThumb(ctx, cx, cy, size, color, down = false) {
  ctx.save();
  ctx.translate(cx, cy);
  if (down) ctx.scale(1, -1);
  const s = size / 100;
  ctx.scale(s, s);
  ctx.fillStyle = color;

  // Sleek iOS SF-Symbol hand.thumbsup.fill silhouette
  fillRoundedRect(ctx, -45, -4, 17, 44, 7, color);

  ctx.beginPath();
  ctx.moveTo(-21, 0);
  ctx.bezierCurveTo(-19, -11, -10, -19, -5, -31);
  ctx.bezierCurveTo(-2, -39, 1, -47, 9, -47);
  ctx.bezierCurveTo(16, -47, 19, -40, 18, -32);
  ctx.bezierCurveTo(17, -25, 14, -19, 13, -15);
  ctx.lineTo(35, -15);
  ctx.bezierCurveTo(44, -15, 48, -9, 46, -2);
  ctx.bezierCurveTo(45, 2, 43, 4, 41, 5);
  ctx.bezierCurveTo(45, 8, 46, 15, 42, 19);
  ctx.bezierCurveTo(41, 20, 39, 21, 38, 21);
  ctx.bezierCurveTo(41, 25, 40, 31, 35, 34);
  ctx.bezierCurveTo(34, 39, 29, 41, 21, 41);
  ctx.lineTo(-7, 41);
  ctx.bezierCurveTo(-17, 41, -21, 35, -21, 26);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawTapbackHaha(ctx, cx, cy, size, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.14);
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `900 ${Math.round(size * 0.44)}px ${SANS}`;
  ctx.fillText("HA", -2, -size * 0.19);
  ctx.fillText("HA", 4, size * 0.21);
  ctx.restore();
}

function drawTapbackExclamation(ctx, cx, cy, size, color) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  const drawBang = (ox, angle) => {
    ctx.save();
    ctx.translate(ox, 0);
    ctx.rotate(angle);
    // Tapered stem
    ctx.beginPath();
    ctx.moveTo(-9, -size * 0.44);
    ctx.quadraticCurveTo(0, -size * 0.48, 9, -size * 0.44);
    ctx.lineTo(6, size * 0.14);
    ctx.quadraticCurveTo(0, size * 0.18, -6, size * 0.14);
    ctx.closePath();
    ctx.fill();
    // Bottom dot
    ctx.beginPath();
    ctx.arc(0, size * 0.34, 8.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  drawBang(-14, -0.14);
  drawBang(16, 0.12);
  ctx.restore();
}

function drawTapbackQuestion(ctx, cx, cy, size, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `900 ${Math.round(size * 0.96)}px ${SANS}`;
  ctx.fillText("?", cx, cy + 4);
  ctx.restore();
}

function drawMenuReplyIcon(ctx, cx, cy, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 5.5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(cx - 8, cy - 22);
  ctx.lineTo(cx - 28, cy - 4);
  ctx.lineTo(cx - 8, cy + 14);
  ctx.moveTo(cx - 26, cy - 4);
  ctx.lineTo(cx + 6, cy - 4);
  ctx.bezierCurveTo(cx + 24, cy - 4, cx + 30, cy + 8, cx + 28, cy + 24);
  ctx.stroke();
  ctx.restore();
}

function drawMenuCopyIcon(ctx, cx, cy, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Front sheet (complete clean rounded rect)
  roundRectPath(ctx, cx - 9, cy - 13, 33, 41, 7);
  ctx.stroke();

  // Back sheet (L-shaped upper-left path stopping cleanly at front sheet edge — zero overlap)
  ctx.beginPath();
  ctx.moveTo(cx - 9, cy + 14);
  ctx.lineTo(cx - 16, cy + 14);
  ctx.quadraticCurveTo(cx - 23, cy + 14, cx - 23, cy + 7);
  ctx.lineTo(cx - 23, cy - 19);
  ctx.quadraticCurveTo(cx - 23, cy - 26, cx - 16, cy - 26);
  ctx.lineTo(cx + 3, cy - 26);
  ctx.quadraticCurveTo(cx + 10, cy - 26, cx + 10, cy - 19);
  ctx.lineTo(cx + 10, cy - 13);
  ctx.stroke();
  ctx.restore();
}

function drawMenuTranslateIcon(ctx, cx, cy, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 4.5;
  ctx.lineJoin = "round";
  roundRectPath(ctx, cx - 26, cy - 24, 34, 34, 7);
  ctx.stroke();
  roundRectPath(ctx, cx - 8, cy - 8, 34, 34, 7);
  ctx.stroke();
  ctx.font = `700 22px ${SANS}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("文", cx - 9, cy - 6);
  ctx.font = `700 21px ${SANS}`;
  ctx.fillText("A", cx + 9, cy + 10);
  ctx.restore();
}

function drawMenuSpeakIcon(ctx, cx, cy, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // Speaker cone
  ctx.beginPath();
  ctx.moveTo(cx - 28, cy - 9);
  ctx.lineTo(cx - 16, cy - 9);
  ctx.lineTo(cx - 2, cy - 22);
  ctx.lineTo(cx - 2, cy + 22);
  ctx.lineTo(cx - 16, cy + 9);
  ctx.lineTo(cx - 28, cy + 9);
  ctx.closePath();
  ctx.fill();
  // Sound waves
  ctx.beginPath();
  ctx.arc(cx + 2, cy, 13, -Math.PI * 0.36, Math.PI * 0.36);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx + 2, cy, 24, -Math.PI * 0.38, Math.PI * 0.38);
  ctx.stroke();
  ctx.restore();
}

function drawMenuMoreIcon(ctx, cx, cy, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, 29, 0, Math.PI * 2);
  ctx.stroke();
  // 3 mathematically centered dots INSIDE the circle
  for (const dx of [-12, 0, 12]) {
    ctx.beginPath();
    ctx.arc(cx + dx, cy, 3.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/* ───────────────────── Fast 1/4-Scale Bokeh Background ───────────────────── */

function renderBlurredBackground(mainCtx, dark) {
  const s = 0.25;
  const bw = Math.round(LOGICAL_W * s);
  const bh = Math.round(LOGICAL_H * s);
  const off = createCanvas(bw, bh);
  const octx = off.getContext("2d");

  octx.fillStyle = dark ? "#000000" : "#FFFFFF";
  octx.fillRect(0, 0, bw, bh);

  octx.save();
  octx.scale(s, s);
  octx.filter = "blur(42px)";

  const recv = dark ? "#262628" : "#E5E5EA";
  const sent = dark ? "#0A84FF" : "#007AFF";

  const chatData = [
    { x: 700,  y: 530,  w: 1000, h: 150, r: 70, c: sent },
    { x: 70,   y: 730,  w: 600,  h: 150, r: 70, c: recv },
    { x: 1200, y: 950,  w: 500,  h: 150, r: 70, c: sent },
    { x: 70,   y: 1200, w: 900,  h: 200, r: 70, c: recv },
    { x: 1100, y: 1450, w: 600,  h: 150, r: 70, c: sent },
    { x: 900,  y: 1620, w: 800,  h: 160, r: 70, c: sent },
    { x: 90,   y: 1820, w: 1000, h: 250, r: 70, c: recv },
    { x: 90,   y: 2100, w: 1000, h: 500, r: 80, c: recv },
    { x: 700,  y: 2640, w: 1000, h: 180, r: 85, c: sent },
    { x: 70,   y: 2910, w: 600,  h: 150, r: 70, c: recv },
    { x: 900,  y: 3100, w: 800,  h: 160, r: 70, c: sent },
    { x: 700,  y: 3280, w: 1000, h: 160, r: 70, c: sent },
    { x: 90,   y: 3500, w: 1000, h: 360, r: 90, c: recv },
  ];

  for (const b of chatData) {
    fillRoundedRect(octx, b.x, b.y, b.w, b.h, b.r, b.c);
  }
  octx.restore();

  // Second full-res Gaussian pass + slight edge bleed so background pills match iOS Haptic Touch bokeh
  mainCtx.save();
  mainCtx.filter = "blur(34px)";
  const bleed = 48;
  mainCtx.drawImage(off, -bleed, -bleed, LOGICAL_W + bleed * 2, LOGICAL_H + bleed * 2);
  mainCtx.restore();

  // Dim backdrop slightly just like iOS Haptic Touch focus overlay
  mainCtx.fillStyle = dark ? "rgba(0, 0, 0, 0.36)" : "rgba(255, 255, 255, 0.32)";
  mainCtx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
}

/* ───────────────────── Pixel-Accurate Unicode Word Wrapper ───────────────────── */

async function wrapUnicodeText(renderer, ctx, rawText, maxWidth, fontSize, maxLines = 12) {
  const clean = String(rawText ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!clean.trim()) return [];

  const paragraphs = clean.split("\n");
  const lines = [];
  const measureOpts = { fontSize, weight: 400 };

  for (const para of paragraphs) {
    if (para === "") {
      lines.push({ text: "", width: 0 });
      continue;
    }

    // Tokenize preserving spaces so multi-word wrapping is exact
    const tokens = para.split(/(\s+)/).filter((t) => t.length > 0);
    let current = "";
    let currentW = 0;

    for (const token of tokens) {
      const candidate = current ? current + token : token.trimStart();
      if (!candidate && !current) continue;
      const candW = (await renderer.measure(ctx, candidate, measureOpts)).width;

      if (candW <= maxWidth) {
        current = candidate;
        currentW = candW;
        continue;
      }

      // Push accumulated line first if non-empty
      if (current.trimEnd()) {
        const trimmed = current.trimEnd();
        const tw = (await renderer.measure(ctx, trimmed, measureOpts)).width;
        lines.push({ text: trimmed, width: tw });
        current = "";
        currentW = 0;
      }

      const trimmedToken = token.trimStart();
      if (!trimmedToken) continue;

      const tokW = (await renderer.measure(ctx, trimmedToken, measureOpts)).width;
      if (tokW <= maxWidth) {
        current = trimmedToken;
        currentW = tokW;
      } else {
        // Hard-break an overly long word / URL by grapheme cluster (never splits emoji!)
        let chunk = "";
        let chunkW = 0;
        for (const g of renderer.segment(trimmedToken)) {
          const next = chunk + g;
          const nextW = (await renderer.measure(ctx, next, measureOpts)).width;
          if (nextW > maxWidth && chunk) {
            lines.push({ text: chunk, width: chunkW });
            chunk = g;
            chunkW = (await renderer.measure(ctx, g, measureOpts)).width;
          } else {
            chunk = next;
            chunkW = nextW;
          }
        }
        current = chunk;
        currentW = chunkW;
      }
    }

    if (current.trimEnd()) {
      const trimmed = current.trimEnd();
      const tw = (await renderer.measure(ctx, trimmed, measureOpts)).width;
      lines.push({ text: trimmed, width: tw });
    }
  }

  if (lines.length > maxLines) {
    const truncated = lines.slice(0, maxLines);
    const ellipsisW = (await renderer.measure(ctx, "…", measureOpts)).width;
    let lastText = truncated[maxLines - 1].text;
    const graphemes = renderer.segment(lastText);
    while (graphemes.length > 1) {
      const test = graphemes.join("").trimEnd() + "…";
      if ((await renderer.measure(ctx, test, measureOpts)).width <= maxWidth) {
        lastText = test;
        break;
      }
      graphemes.pop();
    }
    truncated[maxLines - 1] = {
      text: lastText.endsWith("…") ? lastText : lastText + "…",
      width: Math.min(maxWidth, (await renderer.measure(ctx, lastText, measureOpts)).width + ellipsisW),
    };
    return truncated;
  }

  return lines;
}

const loadOptionalImage = (source) => loadMediaImage(source);

/* ───────────────────── Main iMessage Card Renderer ───────────────────── */

async function renderImsgCanvas(opts) {
  const { clock = "12:00", dark = true, image = null, name = "PikaBotz Inc.", caption = "", profilePic = null, avatar = null, avatarType = "person", watermark } = opts;
  const q = resolveScaledDimensions(LOGICAL_W, LOGICAL_H, opts.quality || "4k", { maxPixels: opts.maxPixels });
  const renderer = await getSharedRenderer({ ensureFonts: true, ensureApple: true, emojiFamily: opts.emojiFamily, emojiFallbackOrder: opts.emojiFallbackOrder, localEmojiDir: opts.localEmojiDir });
  const canvas = createCanvas(q.width, q.height);
  const ctx = canvas.getContext("2d");
  ctx.scale(q.scale, q.scale);

  const primaryText = dark ? "#FFFFFF" : "#000000";
  const iosBlue = dark ? "#0A84FF" : "#007AFF";
  const bubbleFill = dark ? "#262628" : "#E9E9EB";
  const tapbackFill = dark ? "#3A3A3C" : "#FFFFFF";
  const tapbackIconColor = dark ? "#98989D" : "#8E8E93";
  const menuFill = dark ? "rgba(38, 38, 40, 0.94)" : "rgba(248, 248, 250, 0.96)";
  const dividerColor = dark ? "rgba(255, 255, 255, 0.13)" : "rgba(0, 0, 0, 0.12)";

  // 1) Fast blurred iMessage chat background
  renderBlurredBackground(ctx, dark);

  // 2) Top Navigation Header (y: 0..HEADER_H)
  ctx.fillStyle = dark ? "rgba(28, 28, 30, 0.94)" : "rgba(242, 242, 247, 0.95)";
  ctx.fillRect(0, 0, LOGICAL_W, HEADER_H);
  ctx.fillStyle = dividerColor;
  ctx.fillRect(0, HEADER_H - 2, LOGICAL_W, 2);

  // Dynamic Island pill
  const islandW = 540;
  const islandH = 136;
  const islandX = (LOGICAL_W - islandW) / 2;
  const islandY = 34;
  fillRoundedRect(ctx, islandX, islandY, islandW, islandH, 68, "#000000");

  // Subtle camera lens dot inside Dynamic Island
  ctx.fillStyle = "#16161d";
  ctx.beginPath();
  ctx.arc(islandX + islandW - 92, islandY + islandH / 2, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#202a44";
  ctx.beginPath();
  ctx.arc(islandX + islandW - 92, islandY + islandH / 2, 10, 0, Math.PI * 2);
  ctx.fill();

  // Status bar clock (rendered via UnicodeRenderer) & vector icons
  await renderer.drawText(ctx, String(clock || "12:00"), {
    x: 118,
    y: islandY + islandH / 2 + 2,
    fontSize: 66,
    weight: 700,
    primaryFamily: "SF-Pro",
    fillStyle: primaryText,
    align: "left",
    baseline: "middle",
    maxWidth: 380,
  });

  drawSignalBars(ctx, 1320, 74, primaryText);
  drawWifiIcon(ctx, 1468, 129, primaryText);
  drawBatteryIcon(ctx, 1546, 78, primaryText, dark);

  // Header back chevron & FaceTime icon
  drawBackChevron(ctx, 84, 330, iosBlue);
  drawFaceTimeIcon(ctx, 1590, 330, iosBlue);

  // Centered Contact Avatar
  const pfpImg = await loadOptionalImage(profilePic ?? avatar);
  const pfpSize = 186;
  const pfpX = (LOGICAL_W - pfpSize) / 2;
  const pfpY = 210;
  ctx.save();
  ctx.beginPath();
  ctx.arc(pfpX + pfpSize / 2, pfpY + pfpSize / 2, pfpSize / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (pfpImg) {
    const cover = Math.max(pfpSize / pfpImg.width, pfpSize / pfpImg.height);
    const dw = pfpImg.width * cover;
    const dh = pfpImg.height * cover;
    ctx.drawImage(pfpImg, pfpX + (pfpSize - dw) / 2, pfpY + (pfpSize - dh) / 2, dw, dh);
  } else if (["group", "channel"].includes(String(avatarType).toLowerCase())) {
    drawDefaultGroupAvatar(ctx, pfpX, pfpY, pfpSize, pfpSize);
  } else {
    drawDefaultPersonAvatar(ctx, pfpX, pfpY, pfpSize, pfpSize);
  }
  ctx.restore();

  // Contact Name rendered with full Unicode + Apple Emoji support
  const safeName = String(name || "Contact").trim() || "Contact";
  const displayName = safeName.length > 24 ? `${safeName.slice(0, 23)}…` : safeName;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  const nameMeasured = await renderer.measure(ctx, displayName, { fontSize: 52, weight: 500 });
  const nameX = Math.max(180, (LOGICAL_W - nameMeasured.width - 28) / 2);
  const nameY = 466;
  const drawnName = await renderer.drawText(ctx, displayName, {
    x: nameX,
    y: nameY,
    fontSize: 52,
    weight: 500,
    fillStyle: primaryText,
  });

  // Subtle iOS contact chevron right of name
  ctx.save();
  ctx.strokeStyle = dark ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.40)";
  ctx.lineWidth = 4.5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const chevX = drawnName.endX + 16;
  const chevY = nameY - 16;
  ctx.beginPath();
  ctx.moveTo(chevX, chevY - 12);
  ctx.lineTo(chevX + 11, chevY);
  ctx.lineTo(chevX, chevY + 12);
  ctx.stroke();
  ctx.restore();

  // 3) Measure & Lay Out the 3 Focused Cards BEFORE Drawing (Guaranteed Perfect Centering!)
  const startX = 96;
  const safeTop = HEADER_H + 64;
  const safeBottom = LOGICAL_H - FOOTER_H - 64;
  const safeViewportH = safeBottom - safeTop;

  const tapbackW = 1230;
  const tapbackH = 200;
  const gapTapbackToBubble = 56;
  const gapBubbleToMenu = 48;

  const menuW = 1040;
  const menuRowH = 140;
  const menuItems = [
    { label: "Reply",     drawIcon: drawMenuReplyIcon },
    { label: "Copy",      drawIcon: drawMenuCopyIcon },
    { label: "Translate", drawIcon: drawMenuTranslateIcon },
    { label: "Speak",     drawIcon: drawMenuSpeakIcon },
    { label: "More...",   drawIcon: drawMenuMoreIcon },
  ];
  const menuH = menuItems.length * menuRowH;

  // Prepare text lines at exact message font size
  const msgFontSize = 68;
  const msgLineHeight = 92;
  const bubblePadX = 52;
  const bubblePadY = 40;
  const maxBubbleW = 1260;

  const attachedImg = await loadOptionalImage(image);
  const maxTextW = maxBubbleW - bubblePadX * 2;
  const wrappedLines = await wrapUnicodeText(
    renderer,
    ctx,
    caption,
    maxTextW,
    msgFontSize,
    attachedImg ? 8 : 14,
  );

  const hasText = wrappedLines.length > 0;
  const textBlockH = hasText
    ? wrappedLines.length * msgLineHeight + bubblePadY * 2 - (msgLineHeight - msgFontSize)
    : 0;
  const maxMeasuredTextW = hasText ? Math.max(...wrappedLines.map((l) => l.width)) : 0;

  // Compute bubble & image dimensions constrained to safeViewportH so NOTHING ever hits header/footer
  const maxBubbleTotalH = Math.max(
    420,
    safeViewportH - tapbackH - gapTapbackToBubble - gapBubbleToMenu - menuH,
  );

  let imgDrawW = 0;
  let imgDrawH = 0;
  let bubbleW = 0;
  let bubbleH = 0;

  if (attachedImg) {
    const maxImgW = 1140;
    const minImgW = 680;
    const maxImgH = Math.min(1260, Math.max(460, maxBubbleTotalH - textBlockH));
    const aspect = attachedImg.width / Math.max(1, attachedImg.height);

    // Fit proportionally within [maxImgW x maxImgH]
    imgDrawW = maxImgW;
    imgDrawH = imgDrawW / aspect;
    if (imgDrawH > maxImgH) {
      imgDrawH = maxImgH;
      imgDrawW = imgDrawH * aspect;
    }
    if (imgDrawW < minImgW) {
      imgDrawW = minImgW;
      imgDrawH = Math.min(maxImgH, imgDrawW / aspect);
    }

    bubbleW = Math.round(Math.max(imgDrawW, hasText ? Math.min(maxBubbleW, maxMeasuredTextW + bubblePadX * 2) : 0));
    // Re-match image width cleanly to bubble width for authentic edge-to-edge iMessage card
    imgDrawW = bubbleW;
    imgDrawH = Math.round(Math.min(maxImgH, Math.max(360, imgDrawW / aspect)));
    bubbleH = imgDrawH + textBlockH;
  } else {
    bubbleW = Math.round(Math.min(maxBubbleW, Math.max(220, maxMeasuredTextW + bubblePadX * 2)));
    bubbleH = Math.round(Math.max(150, textBlockH));
  }

  const totalStackH = tapbackH + gapTapbackToBubble + bubbleH + gapBubbleToMenu + menuH;
  const stackTopY = Math.round(safeTop + Math.max(0, (safeViewportH - totalStackH) / 2));

  // 4) Draw Tapback Reaction Bar
  const tapbackY = stackTopY;
  ctx.save();
  if (!dark) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.14)";
    ctx.shadowBlur = 42;
    ctx.shadowOffsetY = 14;
  }
  fillRoundedRect(ctx, startX, tapbackY, tapbackW, tapbackH, tapbackH / 2, tapbackFill);
  ctx.restore();

  // Two iOS Tapback callout circles below tapback bar pointing to bubble
  const dotAnchorX = Math.min(startX + bubbleW - 36, startX + tapbackW - 110);
  ctx.fillStyle = tapbackFill;
  ctx.beginPath();
  ctx.arc(dotAnchorX, tapbackY + tapbackH + 10, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(dotAnchorX + 34, tapbackY + tapbackH + 34, 11, 0, Math.PI * 2);
  ctx.fill();

  // 6 evenly spaced crisp vector Tapback icons
  const tapbackCy = tapbackY + tapbackH / 2;
  const iconSlotW = (tapbackW - 88) / 6;
  const tapbackDrawers = [
    (cx) => drawTapbackHeart(ctx, cx, tapbackCy, 86, tapbackIconColor),
    (cx) => drawTapbackThumb(ctx, cx, tapbackCy, 86, tapbackIconColor, false),
    (cx) => drawTapbackThumb(ctx, cx, tapbackCy, 86, tapbackIconColor, true),
    (cx) => drawTapbackHaha(ctx, cx, tapbackCy, 88, tapbackIconColor),
    (cx) => drawTapbackExclamation(ctx, cx, tapbackCy, 92, tapbackIconColor),
    (cx) => drawTapbackQuestion(ctx, cx, tapbackCy, 90, tapbackIconColor),
  ];
  for (let i = 0; i < tapbackDrawers.length; i++) {
    const cx = startX + 44 + iconSlotW * (i + 0.5);
    tapbackDrawers[i](cx);
  }

  // 5) Draw Focused Message Bubble (+ Seamless Tail + Full-Bleed Concentric Image + Text)
  const bubbleY = tapbackY + tapbackH + gapTapbackToBubble;
  const bubbleRadius = 48;

  ctx.save();
  if (!dark) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.12)";
    ctx.shadowBlur = 36;
    ctx.shadowOffsetY = 12;
  }
  fillRoundedRect(ctx, startX, bubbleY, bubbleW, bubbleH, bubbleRadius, bubbleFill);
  ctx.restore();

  // Seamless tail (when text-only or image+text; for image-only still looks crisp with matching fill)
  if (!attachedImg || hasText) {
    drawIncomingBubbleTail(ctx, startX, bubbleY, bubbleH, bubbleFill);
  }

  if (attachedImg) {
    ctx.save();
    // Smooth concentric full-bleed clip matching the bubble's exact corner radius
    const imgRadii = hasText
      ? { tl: bubbleRadius, tr: bubbleRadius, br: 0, bl: 0 }
      : bubbleRadius;
    roundRectPath(ctx, startX, bubbleY, imgDrawW, imgDrawH, imgRadii);
    ctx.clip();

    // Object-fit cover cleanly inside the rounded image frame
    const scale = Math.max(imgDrawW / attachedImg.width, imgDrawH / attachedImg.height);
    const sw = attachedImg.width * scale;
    const sh = attachedImg.height * scale;
    ctx.drawImage(
      attachedImg,
      startX + (imgDrawW - sw) / 2,
      bubbleY + (imgDrawH - sh) / 2,
      sw,
      sh,
    );
    ctx.restore();

    // Subtle hairline separator between image and caption
    if (hasText) {
      ctx.fillStyle = dividerColor;
      ctx.fillRect(startX, bubbleY + imgDrawH, bubbleW, 2);
    }
  }

  if (hasText) {
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    const textAreaTop = bubbleY + imgDrawH;
    const firstBaselineY = textAreaTop + bubblePadY + msgFontSize * 0.82;

    for (let i = 0; i < wrappedLines.length; i++) {
      const line = wrappedLines[i];
      if (!line.text) continue;
      await renderer.drawText(ctx, line.text, {
        x: startX + bubblePadX,
        y: firstBaselineY + i * msgLineHeight,
        fontSize: msgFontSize,
        weight: 400,
        fillStyle: primaryText,
      });
    }
  }

  // 6) Draw iOS Context Menu Card (Reply / Copy / Translate / Speak / More...)
  const menuY = bubbleY + bubbleH + gapBubbleToMenu;
  const menuRadius = 46;

  ctx.save();
  ctx.shadowColor = dark ? "rgba(0, 0, 0, 0.45)" : "rgba(0, 0, 0, 0.16)";
  ctx.shadowBlur = 48;
  ctx.shadowOffsetY = 18;
  fillRoundedRect(ctx, startX, menuY, menuW, menuH, menuRadius, menuFill);
  ctx.restore();

  // Subtle glass border
  ctx.save();
  roundRectPath(ctx, startX, menuY, menuW, menuH, menuRadius);
  ctx.strokeStyle = dark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.07)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  for (let idx = 0; idx < menuItems.length; idx++) {
    const item = menuItems[idx];
    const rowTop = menuY + idx * menuRowH;
    const rowCy = rowTop + menuRowH / 2;

    if (idx > 0) {
      ctx.fillStyle = dividerColor;
      ctx.fillRect(startX, rowTop, menuW, 2);
    }

    ctx.fillStyle = primaryText;
    ctx.font = `400 62px ${SANS}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(item.label, startX + 64, rowCy + 2);

    item.drawIcon(ctx, startX + menuW - 94, rowCy, primaryText);
  }

  // 7) Bottom iOS Home Indicator Bar + Properly Aligned Watermark (Dark & Light Safe)
  const homeBarW = 600;
  const homeBarH = 18;
  fillRoundedRect(
    ctx,
    (LOGICAL_W - homeBarW) / 2,
    LOGICAL_H - 58,
    homeBarW,
    homeBarH,
    9,
    dark ? "rgba(255, 255, 255, 0.92)" : "rgba(0, 0, 0, 0.88)",
  );

  await drawWatermark(ctx, renderer, LOGICAL_W, LOGICAL_H, watermark, { defaultEnabled: true });
  return canvas;
}

export const imessage = createGenerator({
  name: "imessage",
  aliases: ["screenshotIMSG", "imsg"],
  category: "chat",
  description: "Authentic iOS iMessage Haptic Touch dark/light screenshot card with vector status icons & full Unicode/Emoji rendering.",
  defaultVersion: "1",
  versionsMap: { "1": renderImsgCanvas },
  defaults: { clock: "12:00", dark: true, name: "PikaBotz Inc.", caption: "", avatarType: "person", quality: "4k" },
  schema: { clock: { type: "string" }, dark: { type: "boolean" }, image: {}, name: { type: "string" }, caption: { type: "string" }, avatar: {}, avatarType: { enum: ["person", "group", "channel"] } },
});
export const screenshotIMSG = imessage;
