import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { createGenerator } from "../../core/builder.js";
import { BUNDLED_DEFAULTS_DIR } from "../../core/paths.js";
import { resolveScaledDimensions, QUALITY_PRESETS } from "../../core/quality.js";
import { loadMediaImage } from "../../core/media.js";
import { drawWatermark } from "../../core/watermark.js";
import { ensureAppleFont, ensureBundledFontsRegistered, getSharedEmojiRenderer, getSharedRenderer } from "../../renderer/index.js";

const DEFAULT_BG_PATH = path.join(BUNDLED_DEFAULTS_DIR, "night_city.png");
const SANS = '"SF-Pro", "SF Pro", "Noto Sans", "Inter", "Segoe UI", "DejaVu Sans", sans-serif';

const LOGICAL_W = 1920;
const MONTH_SECONDS = 30 * 86400;

export const UPTIME_QUALITIES = QUALITY_PRESETS;

/**
 * Distinct per-unit color palette applied strictly to each unit's circle ring
 * and bottom progress bar (numbers stay crisp white, labels neutral silver).
 */
export const UPTIME_V2_UNIT_COLORS = Object.freeze({
  months:  { start: "#a78bfa", end: "#6366f1", glow: "#818cf8" },
  days:    { start: "#38bdf8", end: "#0284c7", glow: "#38bdf8" },
  hours:   { start: "#34d399", end: "#059669", glow: "#10b981" },
  minutes: { start: "#fbbf24", end: "#d97706", glow: "#f59e0b" },
  seconds: { start: "#fb7185", end: "#e11d48", glow: "#f43f5e" },
});


function hexToRgba(hex, alpha = 1) {
  const clean = String(hex || "#38bdf8").replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(56, 189, 248, ${alpha})`;
  return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`;
}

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
 * Computes the dynamic V2 uptime state, circles, bottom bars, and exact
 * auto-adjusted logical canvas height for any uptime in seconds.
 *
 *  - State 1 (`< 1h`):    Circles = [HOURS (dimmed), MINUTES (dimmed if 0), SECONDS] | Bars = []
 *  - State 2 (`1h..29d`): Circles = [DAYS (dimmed if 0), HOURS, MINUTES]             | Bars = [SECONDS]
 *  - State 3 (`30d+`):    Circles = [MONTHS, DAYS (dimmed if 0), HOURS]              | Bars = [MINUTES, SECONDS]
 */
export function computeUptimeV2Layout(totalSecondsInput = 0) {
  const totalSec = Math.max(0, Math.floor(Number(totalSecondsInput) || 0));
  const months = Math.floor(totalSec / MONTH_SECONDS);
  const remAfterMonths = totalSec % MONTH_SECONDS;
  const days = Math.floor(remAfterMonths / 86400);
  const hours = Math.floor((remAfterMonths % 86400) / 3600);
  const minutes = Math.floor((remAfterMonths % 3600) / 60);
  const seconds = Math.floor(remAfterMonths % 60);

  let state;
  let circles;
  let bars;

  if (totalSec >= MONTH_SECONDS) {
    state = 3;
    circles = [
      { key: "months", label: "MONTHS", val: months, max: 12, active: true, color: UPTIME_V2_UNIT_COLORS.months },
      { key: "days", label: "DAYS", val: days, max: 30, active: days > 0, color: UPTIME_V2_UNIT_COLORS.days },
      { key: "hours", label: "HOURS", val: hours, max: 24, active: true, color: UPTIME_V2_UNIT_COLORS.hours },
    ];
    bars = [
      { key: "minutes", label: "MINUTES", val: minutes, max: 60, text: `${minutes}m`, color: UPTIME_V2_UNIT_COLORS.minutes },
      { key: "seconds", label: "SECONDS", val: seconds, max: 60, text: `${seconds}s`, color: UPTIME_V2_UNIT_COLORS.seconds },
    ];
  } else if (totalSec >= 3600) {
    state = 2;
    circles = [
      { key: "days", label: "DAYS", val: days, max: 30, active: days > 0, color: UPTIME_V2_UNIT_COLORS.days },
      { key: "hours", label: "HOURS", val: hours, max: 24, active: true, color: UPTIME_V2_UNIT_COLORS.hours },
      { key: "minutes", label: "MINUTES", val: minutes, max: 60, active: true, color: UPTIME_V2_UNIT_COLORS.minutes },
    ];
    bars = [
      { key: "seconds", label: "SECONDS", val: seconds, max: 60, text: `${seconds}s`, color: UPTIME_V2_UNIT_COLORS.seconds },
    ];
  } else {
    state = 1;
    circles = [
      { key: "hours", label: "HOURS", val: 0, max: 24, active: false, color: UPTIME_V2_UNIT_COLORS.hours },
      { key: "minutes", label: "MINUTES", val: minutes, max: 60, active: minutes > 0, color: UPTIME_V2_UNIT_COLORS.minutes },
      { key: "seconds", label: "SECONDS", val: seconds, max: 60, active: true, color: UPTIME_V2_UNIT_COLORS.seconds },
    ];
    bars = [];
  }

  // Exact auto-adjusted card geometry (huge non-touching circles, zero wasted bottom space)
  const outerPad = 56;
  const circleRadius = 198;
  const ringWidth = 26;
  const topSpace = 112;
  const circleCenterY = outerPad + topSpace + circleRadius;
  const labelY = circleCenterY + circleRadius + 68;
  const barRowStep = 76;
  const barStartY = labelY + 86;

  const cardBottom = bars.length > 0
    ? barStartY + (bars.length - 1) * barRowStep + 56
    : labelY + 64;
  const logicalHeight = cardBottom + outerPad;

  return {
    state,
    totalSeconds: totalSec,
    units: { months, days, hours, minutes, seconds },
    circles,
    bars,
    geometry: {
      logicalWidth: LOGICAL_W,
      logicalHeight,
      outerPad,
      cardX: outerPad,
      cardY: outerPad,
      cardW: LOGICAL_W - outerPad * 2,
      cardH: logicalHeight - outerPad * 2,
      circleRadius,
      ringWidth,
      circleCenterY,
      labelY,
      barStartY,
      barRowStep,
      circleCentersX: [380, 960, 1540],
    },
  };
}

function drawMinimalClockIcon(ctx, cx, cy, r, strokeStyle) {
  ctx.save();
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx, cy - r * 0.56);
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + r * 0.44, cy + r * 0.14);
  ctx.stroke();
  ctx.restore();
}

async function renderUptimeV2(totalSec, opts = {}) {
  ensureBundledFontsRegistered();
  await ensureAppleFont().catch(() => {});
  const renderer = await getSharedRenderer({ ensureFonts: true, ensureApple: true, emojiFamily: opts.emojiFamily, emojiFallbackOrder: opts.emojiFallbackOrder, localEmojiDir: opts.localEmojiDir });
  const layout = computeUptimeV2Layout(totalSec);
  const g = layout.geometry;
  const q = resolveScaledDimensions(g.logicalWidth, g.logicalHeight, opts.quality || "4k", { maxPixels: opts.maxPixels });
  const canvas = createCanvas(q.width, q.height);
    const ctx = canvas.getContext("2d");
    ctx.scale(q.scale, q.scale);

    // 1) Pure minimal obsidian backdrop (zero external image downloads, zero blur)
    const bgGrad = ctx.createLinearGradient(0, 0, g.logicalWidth, g.logicalHeight);
    bgGrad.addColorStop(0, "#090a0e");
    bgGrad.addColorStop(0.55, "#0d0f15");
    bgGrad.addColorStop(1, "#11141c");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, g.logicalWidth, g.logicalHeight);

    // 2) Sleek Apple-style matte dark glass card container
    ctx.save();
    roundRectPath(ctx, g.cardX, g.cardY, g.cardW, g.cardH, 42);
    const cardFill = ctx.createLinearGradient(0, g.cardY, 0, g.cardY + g.cardH);
    cardFill.addColorStop(0, "rgba(24, 27, 36, 0.72)");
    cardFill.addColorStop(1, "rgba(14, 16, 22, 0.88)");
    ctx.fillStyle = cardFill;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.09)";
    ctx.stroke();
    ctx.restore();

    // 3) Render the 3 huge, non-touching Swiss Rings
    const startAngle = -Math.PI / 2;

    layout.circles.forEach((item, idx) => {
      const cx = g.circleCentersX[idx];
      const cy = g.circleCenterY;
      const r = g.circleRadius;
      const active = Boolean(item.active);
      const col = item.color;

      // Soft ambient halo behind active ring only
      if (active) {
        ctx.save();
        const halo = ctx.createRadialGradient(cx, cy, r * 0.65, cx, cy, r * 1.32);
        halo.addColorStop(0, hexToRgba(col.glow, 0.14));
        halo.addColorStop(1, hexToRgba(col.glow, 0));
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 1.32, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Inner recessed dark disc
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r - g.ringWidth * 0.55, 0, Math.PI * 2);
      ctx.fillStyle = active ? "rgba(12, 14, 20, 0.85)" : "rgba(12, 14, 20, 0.45)";
      ctx.fill();
      ctx.restore();

      // Base circular track
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.lineWidth = g.ringWidth;
      ctx.strokeStyle = active
        ? hexToRgba(col.start, 0.14)
        : "rgba(148, 163, 184, 0.10)";
      ctx.stroke();
      ctx.restore();

      // Colored progress arc (active rings only)
      if (active) {
        const rawRatio = item.max > 0 ? item.val / item.max : 0;
        const clampedRatio = item.val > 0 ? Math.max(0.035, Math.min(1, rawRatio)) : 0.012;
        const endAngle = startAngle + clampedRatio * Math.PI * 2;

        ctx.save();
        const arcGrad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
        arcGrad.addColorStop(0, col.start);
        arcGrad.addColorStop(1, col.end);

        ctx.shadowColor = hexToRgba(col.glow, 0.72);
        ctx.shadowBlur = 24;
        ctx.lineCap = "round";
        ctx.lineWidth = g.ringWidth;
        ctx.strokeStyle = arcGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, r, startAngle, endAngle);
        ctx.stroke();
        ctx.restore();
      }

      // Crisp number ONLY inside the circle (no icons, no unit suffix, no percentage)
      const valText = String(item.val).padStart(2, "0");
      ctx.save();
      ctx.font = `700 ${valText.length > 2 ? 116 : 138}px ${SANS}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = active ? "#f8fafc" : "rgba(255, 255, 255, 0.18)";
      ctx.fillText(valText, cx, cy + 4);
      ctx.restore();

      // Clean uppercase label underneath
      ctx.save();
      ctx.font = `600 28px ${SANS}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = active ? "rgba(226, 232, 240, 0.84)" : "rgba(148, 163, 184, 0.24)";
      ctx.fillText(item.label, cx, g.labelY);
      ctx.restore();
    });

    // 4) Dynamic bottom progress bars (only drawn in State 2 & State 3)
    if (layout.bars.length > 0) {
      const innerPadX = 112;
      const leftX = g.cardX + innerPadX;
      const rightX = g.cardX + g.cardW - innerPadX;
      const labelColW = 310;
      const barX = leftX + labelColW;
      const barW = rightX - barX;
      const barH = 18;

      // Subtle divider separating circles from bottom bars
      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
      ctx.fillRect(leftX, g.barStartY - 46, rightX - leftX, 1.5);
      ctx.restore();

      layout.bars.forEach((bar, bIdx) => {
        const rowY = g.barStartY + bIdx * g.barRowStep;
        const col = bar.color;
        const pct = Math.max(0.02, Math.min(1, bar.val / bar.max));

        drawMinimalClockIcon(ctx, leftX + 14, rowY, 12, "rgba(148, 163, 184, 0.72)");

        ctx.save();
        ctx.font = `600 24px ${SANS}`;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "rgba(226, 232, 240, 0.85)";
        ctx.fillText(`${bar.label}  •  ${bar.text}`, leftX + 40, rowY + 1);
        ctx.restore();

        // Bar track
        ctx.save();
        roundRectPath(ctx, barX, rowY - barH / 2, barW, barH, barH / 2);
        ctx.fillStyle = hexToRgba(col.start, 0.14);
        ctx.fill();
        ctx.restore();

        // Colored glowing bar fill
        const fillW = Math.max(barH, barW * pct);
        ctx.save();
        const barGrad = ctx.createLinearGradient(barX, rowY, barX + fillW, rowY);
        barGrad.addColorStop(0, col.start);
        barGrad.addColorStop(1, col.end);
        ctx.shadowColor = hexToRgba(col.glow, 0.65);
        ctx.shadowBlur = 16;
        roundRectPath(ctx, barX, rowY - barH / 2, fillW, barH, barH / 2);
        ctx.fillStyle = barGrad;
        ctx.fill();
        ctx.restore();
      });
    }

    await drawWatermark(ctx, renderer, g.logicalWidth, g.logicalHeight, opts.watermark, { defaultEnabled: true });
    return canvas;
}

async function renderLegacyV1({ d = 0, h = 0, m = 0, s = 0, bg = null, emoji = "💻", opts = {} }) {
  ensureBundledFontsRegistered();
  const emojiRenderer = getSharedEmojiRenderer({ emojiFamily: opts.emojiFamily, emojiFallbackOrder: opts.emojiFallbackOrder, localEmojiDir: opts.localEmojiDir });
  const renderer = await getSharedRenderer({ ensureFonts: true, ensureApple: true, emojiFamily: opts.emojiFamily, emojiFallbackOrder: opts.emojiFallbackOrder, localEmojiDir: opts.localEmojiDir });
  const width = 3840, height = 1243;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  const img = await loadMediaImage(bg, { fallbackPath: DEFAULT_BG_PATH });
    const scale = Math.max(width / img.width, height / img.height);
    const newWidth = img.width * scale;
    const newHeight = img.height * scale;
    const x = (width - newWidth) / 2;
    const y = (height - newHeight) / 2;
    ctx.filter = "brightness(0.1) blur(50px)";
    ctx.drawImage(img, x, y, newWidth, newHeight);
    ctx.filter = "none";
    const gradient = ctx.createLinearGradient(0, height * 0.6, 0, height);
    gradient.addColorStop(0, "rgba(0, 0, 0, 0)");
    gradient.addColorStop(1, "rgba(0, 0, 0, 1)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, height * 0.6, width, height * 0.4);
    const radius = 450;
    const thickness = 60;
    const gap = 1150;
    const centerX = width / 2;
    const centerY = height / 2;
    const gradients = [
      ["#0400ff", "red"],
      ["#0400ff", "yellow"],
      ["#0400ff", "#fe30ea"],
    ];
    const divisions = [8, 24, 60];
    const indicatorValues = [Math.min(7, d), h, m];
    [centerX - gap, centerX, centerX + gap].forEach((cx, index) => {
      const grad = ctx.createLinearGradient(cx - radius, centerY, cx + radius, centerY);
      grad.addColorStop(0, gradients[index][0]);
      grad.addColorStop(1, gradients[index][1]);
      const totalPoints = divisions[index];
      const indicatorAngle =
        Math.PI * 0.65 +
        (indicatorValues[index] / (totalPoints - 1)) * (Math.PI * (2.35 - 0.65));
      ctx.shadowBlur = 30;
      ctx.shadowColor = "#0400ff";
      ctx.beginPath();
      ctx.arc(cx, centerY, radius, Math.PI * 0.65, indicatorAngle);
      ctx.lineWidth = thickness;
      ctx.strokeStyle = grad;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, centerY, radius - 120, Math.PI * 0.65, Math.PI * 2.35);
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = "#030133";
      ctx.beginPath();
      ctx.arc(cx, centerY, 270, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.arc(cx, centerY, radius, indicatorAngle, Math.PI * 2.35);
      ctx.lineWidth = thickness;
      ctx.strokeStyle = "#080808";
      ctx.stroke();
      ctx.globalAlpha = 1;
      for (let i = 0; i < totalPoints; i++) {
        const angle = Math.PI * 0.65 + (i / (totalPoints - 1)) * (Math.PI * (2.35 - 0.65));
        const textX = cx + (radius - 70) * Math.cos(angle);
        const textY = centerY + (radius - 70) * Math.sin(angle);
        ctx.globalAlpha = i <= indicatorValues[index] ? 1 : 0.3;
        ctx.fillStyle = "#304fff";
        ctx.font = "40px Arial";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        if (index === 0) {
          if (i < 7) {
            ctx.fillText(i.toString(), textX, textY);
            for (let j = 1; j <= 5; j++) {
              const dotAngle = angle + ((Math.PI * (2.35 - 0.65)) / (totalPoints - 1)) * (j / 6);
              ctx.font = "15px Arial";
              ctx.fillText("•", cx + (radius - 60) * Math.cos(dotAngle), centerY + (radius - 60) * Math.sin(dotAngle));
            }
          }
        } else if (index === 2) {
          if (i % 10 === 0 || i === 59) ctx.fillText(i.toString().padStart(2, "0"), textX, textY);
          else if (i % 2 === 0) {
            ctx.font = "20px Arial";
            ctx.fillText("•", textX, textY);
          }
        } else {
          ctx.fillText(i.toString().padStart(2, "0"), textX, textY);
        }
        ctx.globalAlpha = 1;
        if (i === indicatorValues[index]) {
          const markX = cx + (radius + 10) * Math.cos(angle);
          const markY = centerY + (radius + 10) * Math.sin(angle);
          ctx.shadowBlur = 25;
          ctx.shadowColor = "#ffffff";
          ctx.beginPath();
          ctx.moveTo(markX, markY);
          ctx.lineTo(markX + 40 * Math.cos(angle), markY + 40 * Math.sin(angle));
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 6;
          ctx.stroke();
          ctx.shadowBlur = 0;
        }
      }
    });
    ctx.shadowColor = "white";
    ctx.shadowBlur = 10;
    ctx.font = '180px "ArchivoBlack-Regular"';
    ctx.textAlign = "center";
    ctx.fillStyle = "white";
    ctx.fillText(`${d}d`, width / 2 - width / 2 / 1.65, height / 2);
    ctx.fillText(`${h}h`, width / 2, height / 2);
    ctx.fillText(`${m}m`, width / 2 + width / 2 / 1.65, height / 2);
    ctx.fillText(`${s}s`, width / 2 + width / 2 / 1.15, height / 2 + height / 2 / 1.3);
    ctx.shadowBlur = 0;
    const emojiImg = emojiRenderer ? await emojiRenderer.load(emoji).catch(() => null) : null;
    if (emojiImg) {
      ctx.drawImage(emojiImg, width / 20 - 90, height / 8 - 140, 180, 180);
    } else {
      await renderer.drawText(ctx, String(emoji || "💻"), {
        x: width / 20,
        y: height / 8,
        fontSize: 160,
        weight: 700,
        primaryFamily: "SF-Pro",
        fillStyle: "#ffffff",
        align: "center",
        baseline: "middle",
        maxWidth: 320,
      });
    }
  await drawWatermark(ctx, renderer, width, height, opts.watermark, { defaultEnabled: true });
  const scaled = resolveScaledDimensions(width, height, opts.quality || "4k", { maxPixels: opts.maxPixels });
  if (scaled.width === width && scaled.height === height) return canvas;
  const out = createCanvas(scaled.width, scaled.height);
  out.getContext("2d").drawImage(canvas, 0, 0, scaled.width, scaled.height);
  return out;
}

function resolveTotalSec(opts = {}) {
  if (Number.isFinite(Number(opts.totalSeconds))) return Math.max(0, Math.floor(Number(opts.totalSeconds)));
  return Math.max(0, Math.floor((Number(opts.d) || 0) * 86400 + (Number(opts.h) || 0) * 3600 + (Number(opts.m) || 0) * 60 + (Number(opts.s) || 0)));
}

export const uptime = createGenerator({
  name: "uptime",
  aliases: ["uptimeThumbnail", "runtime"],
  category: "cards",
  description: "Uptime stats card (v1: classic analog gauges with photo backdrop, v2: Swiss Rings digital HUD).",
  defaultVersion: "2",
  versionsMap: {
    "1": (opts) => {
      const sec = resolveTotalSec(opts);
      return renderLegacyV1({ d: Math.floor(sec / 86400), h: Math.floor((sec % 86400) / 3600), m: Math.floor((sec % 3600) / 60), s: Math.floor(sec % 60), bg: opts.bg ?? opts.background ?? null, emoji: opts.emoji ?? "💻", opts });
    },
    "2": (opts) => renderUptimeV2(resolveTotalSec(opts), opts),
  },
  defaults: { d: 0, h: 0, m: 0, s: 0, emoji: "💻", quality: "4k", version: 2 },
  schema: { totalSeconds: { type: "number", min: 0 }, d: { type: "number", min: 0 }, h: { type: "number", min: 0 }, m: { type: "number", min: 0 }, s: { type: "number", min: 0 }, background: {}, emoji: { type: "string" } },
});
export const uptimeThumbnail = uptime;
