import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { createGenerator } from "../../core/builder.js";
import { BUNDLED_DEFAULTS_DIR } from "../../core/paths.js";
import { resolveScaledDimensions } from "../../core/quality.js";
import { applyColorOpacity, parsePaintSpec, resolveCanvasPaint } from "../../core/paint.js";
import { loadMediaImage, createDefaultAvatarCanvas, drawCover, drawFittedImage } from "../../core/media.js";
import { drawWatermark } from "../../core/watermark.js";
import { getSharedRenderer, ensureBundledFontsRegistered, resolveFontFamily } from "../../renderer/index.js";

const DEFAULT_BG_PATH = path.join(BUNDLED_DEFAULTS_DIR, "night_city.png");
const CANVAS_W = 2400;
const CANVAS_H = 905;

// Exact diagonal cutout edge geometry: (1255, 667) -> (2039, 22)
const CUTOUT_DIAG_ANGLE = Math.atan2(22 - 667, 2039 - 1255); // -39.44°

const loadImageSafe = (src, fallbackPath = null) => loadMediaImage(src, { fallbackPath });

/**
 * Formats numeric member counts into crisp English ordinals (`1` -> `"1st Member"`,
 * `24` -> `"24th Member"`), while preserving any custom string passed by the caller.
 */
export function formatMemberCountLabel(value) {
  if (value === null || value === undefined || value === false) return "";
  const raw = String(value).trim();
  if (!raw) return "";
  if (/^\d+$/.test(raw)) {
    const n = Number.parseInt(raw, 10);
    const suffix = n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th";
    return `${n}${suffix} Member Count`;
  }
  return raw;
}

/**
 * Draws the crisp top-right platform badge (`cx=2300, cy=126, r=64`):
 *  - `"WA"` -> Green WhatsApp emblem
 *  - `"TG"` -> Blue Telegram emblem
 */
function drawPlatformBadge(ctx, platform) {
  const plat = String(platform || "").trim().toUpperCase();
  if (plat !== "WA" && plat !== "TG") return;

  const cx = 2300;
  const cy = 126;
  const r = 64;
  const isTg = plat === "TG";

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = isTg ? "#2AABEE" : "#44b960";
  ctx.fill();

  if (isTg) {
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.moveTo(cx + 31, cy - 26);
    ctx.lineTo(cx - 35, cy - 1);
    ctx.lineTo(cx - 12, cy + 8);
    ctx.lineTo(cx + 19, cy - 14);
    ctx.lineTo(cx - 5, cy + 13);
    ctx.lineTo(cx - 4, cy + 29);
    ctx.lineTo(cx + 7, cy + 19);
    ctx.lineTo(cx + 21, cy + 29);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 7.5;
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.arc(cx, cy - 1, 35, Math.PI * 0.78, Math.PI * 2.58, false);
    ctx.lineTo(cx - 37, cy + 36);
    ctx.closePath();
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.moveTo(cx - 14, cy - 17);
    ctx.quadraticCurveTo(cx - 18, cy - 12, cx - 15, cy - 4);
    ctx.quadraticCurveTo(cx - 10, cy + 9, cx + 4, cy + 15);
    ctx.quadraticCurveTo(cx + 12, cy + 18, cx + 18, cy + 13);
    ctx.lineTo(cx + 20, cy + 8);
    ctx.quadraticCurveTo(cx + 21, cy + 5, cx + 17, cy + 3);
    ctx.lineTo(cx + 10, cy + 0);
    ctx.quadraticCurveTo(cx + 8, cy - 1, cx + 6, cy + 2);
    ctx.lineTo(cx + 4, cy + 5);
    ctx.quadraticCurveTo(cx - 2, cy + 2, cx - 6, cy - 5);
    ctx.lineTo(cx - 3, cy - 8);
    ctx.quadraticCurveTo(cx - 2, cy - 10, cx - 3, cy - 12);
    ctx.lineTo(cx - 6, cy - 18);
    ctx.quadraticCurveTo(cx - 8, cy - 21, cx - 11, cy - 19);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Procedural greeting frame (`2400x905`) with transparent diagonal cutout window,
 * bottom-left compartment accent stripe, and optional WA/TG platform badge.
 */
export function buildGreetingFrameCanvas(platform = "") {
  const frame = createCanvas(CANVAS_W, CANVAS_H);
  const fctx = frame.getContext("2d");

  // 1) Solid dark charcoal body (#1c1f24)
  fctx.fillStyle = "#1c1f24";
  fctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  // 2) Subtle bottom-right edge trim (#141a1b)
  fctx.fillStyle = "#141a1b";
  fctx.fillRect(966, 886, CANVAS_W - 966, CANVAS_H - 886);

  // 3) Slim #121719 diagonal shadow ribbon aligned flush with the cutout corner (1255, 667)
  fctx.fillStyle = "#121719";
  fctx.beginPath();
  fctx.moveTo(1255, 667);
  fctx.lineTo(1284, 667);
  fctx.lineTo(995, CANVAS_H);
  fctx.lineTo(966, CANVAS_H);
  fctx.closePath();
  fctx.fill();

  // 4) Inner dark #121719 frame borders (top strip touches the right wall completely!)
  fctx.fillStyle = "#121719";
  fctx.fillRect(0, 0, CANVAS_W, 22);
  fctx.fillRect(0, 0, 17, 686);
  fctx.fillRect(0, 667, 1272, 19);

  // 5) Crisp silver-white horizontal + angled diagonal accent stripe (bottom-left)
  fctx.save();
  fctx.strokeStyle = "#e8eaed";
  fctx.lineWidth = 11;
  fctx.lineJoin = "miter";
  fctx.lineCap = "butt";
  fctx.shadowColor = "rgba(232, 234, 237, 0.35)";
  fctx.shadowBlur = 4;
  fctx.beginPath();
  fctx.moveTo(0, 801);
  fctx.lineTo(815, 801);
  fctx.lineTo(688, CANVAS_H + 4);
  fctx.stroke();
  fctx.restore();

  // 6) Optional top-right platform badge (only drawn when WA or TG is explicitly provided)
  drawPlatformBadge(fctx, platform);

  // 7) Punch out exact transparent trapezoid window so blurred background shows through
  fctx.save();
  fctx.globalCompositeOperation = "destination-out";
  fctx.beginPath();
  fctx.moveTo(17, 22);
  fctx.lineTo(2039, 22);
  fctx.lineTo(1255, 667);
  fctx.lineTo(17, 667);
  fctx.closePath();
  fctx.fill();
  fctx.restore();

  return frame;
}

function normalizeMemberRing(opts) {
  const raw = opts.memberAvatarRing;
  const explicitColor = opts.memberAvatarRingColor ?? opts.ringColor ?? null;
  const explicitWidth = opts.memberAvatarRingWidth ?? opts.ringWidth;

  if (raw === false) return { enabled: false, color: null, width: 0, gap: 0 };
  if (raw && typeof raw === "object") {
    return {
      enabled: raw.enabled !== false,
      color: raw.color ?? explicitColor ?? "rainbow",
      width: Math.max(4, Math.min(36, Number(raw.width ?? explicitWidth ?? 12))),
      gap: Math.max(0, Math.min(20, Number(raw.gap ?? 6))),
    };
  }
  const enabled = raw === true || Boolean(explicitColor);
  return {
    enabled,
    color: explicitColor || "rainbow",
    width: Math.max(4, Math.min(36, Number(explicitWidth ?? 12))),
    gap: 6,
  };
}

function normalizeNameShadow(opts) {
  const raw = opts.memberNameShadow;
  if (raw === false) return { enabled: false };
  const obj = typeof raw === "object" && raw !== null ? raw : {};
  return {
    enabled: obj.enabled !== false,
    color: opts.memberNameShadowColor ?? opts.shadowColor ?? obj.color ?? "#000000",
    opacity: Math.max(0, Math.min(1, Number(opts.memberNameShadowOpacity ?? obj.opacity ?? 0.78))),
    blur: Math.max(0, Math.min(80, Number(opts.memberNameShadowBlur ?? obj.blur ?? 20))),
    offsetX: Number(opts.memberNameShadowOffsetX ?? obj.offsetX ?? 4),
    offsetY: Number(opts.memberNameShadowOffsetY ?? obj.offsetY ?? 5),
  };
}

async function fitTextSize(renderer, ctx, text, { startSize, minSize, step = 4, maxWidth, weight = 700, primaryFamily }) {
  let fontSize = startSize;
  let finalText = text;
  let m = await renderer.measure(ctx, finalText, { fontSize, weight, primaryFamily });
  while (m.width > maxWidth && fontSize > minSize) {
    fontSize -= step;
    m = await renderer.measure(ctx, finalText, { fontSize, weight, primaryFamily });
  }
  if (m.width > maxWidth) {
    finalText = await renderer.truncate(ctx, finalText, maxWidth, { fontSize, weight, primaryFamily, ellipsis: "..." });
    m = await renderer.measure(ctx, finalText, { fontSize, weight, primaryFamily });
  }
  return { text: finalText, fontSize, width: m.width };
}

async function generateThumbnailCore(opts = {}) {
  ensureBundledFontsRegistered();

  // Support `greetingText` (canonical) with silent fallback for legacy `mainText` / `type`
  const isLegacyLeave = ["goodbye", "leave", "leaving"].includes(String(opts.type || "").toLowerCase());
  const rawGreetingText = opts.greetingText ?? opts.mainText ?? (isLegacyLeave ? "GOODBYE" : "WELCOME");
  const greetingText = String(rawGreetingText || "WELCOME").trim().toUpperCase();

  const rawGcName = String(opts.gcName ?? opts.groupName ?? "Community").trim() || "Community";
  const rawMemberName = String(opts.memberName ?? opts.username ?? "Member").trim() || "Member";
  const memberCountLabel = formatMemberCountLabel(opts.memberCount);

  const themeColor = opts.themeColor ?? (isLegacyLeave ? "#f70c0c" : "#ffffff");
  const platformRaw = opts.platform !== undefined && opts.platform !== null ? String(opts.platform).trim() : "";
  const platformUpper = platformRaw.toUpperCase();
  const hasPlatformBadge = platformUpper === "WA" || platformUpper === "TG";
  const hideBadgeCompletely = opts.platform === false || platformUpper === "NONE";

  const bgBanner = opts.background ?? opts.bgBanner ?? null;
  const gcAvatar = opts.gcAvatar ?? opts.groupAvatar ?? null;
  const userAvatar = opts.userAvatar ?? opts.avatar ?? null;
  const bgBlur = Math.max(0, Math.min(60, Number.isFinite(Number(opts.backgroundBlur)) ? Number(opts.backgroundBlur) : 14));

  // Default font is SF-Pro across EVERY text element (with per-field overrides!)
  const baseFont = resolveFontFamily(opts.font, "SF-Pro");
  const memberNameFont = resolveFontFamily(opts.memberNameFont ?? opts.nameFont ?? baseFont, baseFont);
  const gcNameFont = resolveFontFamily(opts.gcNameFont ?? baseFont, baseFont);
  const greetingFont = resolveFontFamily(opts.greetingFont ?? opts.mainTextFont ?? baseFont, baseFont);
  const memberCountFont = resolveFontFamily(opts.memberCountFont ?? baseFont, baseFont);

  // Colors: all text fields inherit `themeColor` unless individually overridden
  const memberNameColor = opts.memberNameColor ?? opts.nameColor ?? themeColor;
  const gcNameColor = opts.gcNameColor ?? themeColor;
  const greetingColor = opts.greetingColor ?? opts.mainTextColor ?? themeColor;
  const memberCountColor = opts.memberCountColor ?? themeColor;

  const memberRing = normalizeMemberRing(opts);
  const nameShadow = normalizeNameShadow(opts);

  const [renderer, loadedGc, loadedUser, bannerImg] = await Promise.all([
    getSharedRenderer({
      ensureFonts: true,
      ensureApple: true,
      emojiFamily: opts.emojiFamily,
      emojiFallbackOrder: opts.emojiFallbackOrder,
      localEmojiDir: opts.localEmojiDir,
    }),
    loadImageSafe(gcAvatar),
    loadImageSafe(userAvatar),
    loadImageSafe(bgBanner, DEFAULT_BG_PATH),
  ]);

  const gcAvatarImg = loadedGc || createDefaultAvatarCanvas(512, { type: "group" });
  const memberAvatarImg = loadedUser || createDefaultAvatarCanvas(512, { type: "person" });

  const canvas = createCanvas(CANVAS_W, CANVAS_H);
  const ctx = canvas.getContext("2d");

  // ── 1) Background Banner behind the Cutout Window (`backgroundBlur` customizable) ──
  if (bannerImg) {
    drawFittedImage(ctx, bannerImg, 0, 0, 2060, 690, { fit: "cover", blur: bgBlur });
    // Subtle readability scrim so light/colored member names pop cleanly
    ctx.fillStyle = "rgba(10, 14, 24, 0.34)";
    ctx.fillRect(0, 0, 2060, 690);
  } else if (bgBanner && parsePaintSpec(bgBanner, "transparent").kind !== "none") {
    ctx.fillStyle = resolveCanvasPaint(ctx, bgBanner, { x: 0, y: 0, w: 2060, h: 690 }, "#1e293b");
    ctx.fillRect(0, 0, 2060, 690);
  } else {
    const fb = ctx.createLinearGradient(0, 0, 2060, 690);
    fb.addColorStop(0, "#1e293b");
    fb.addColorStop(1, "#0f172a");
    ctx.fillStyle = fb;
    ctx.fillRect(0, 0, 2060, 690);
  }

  // ── 2) Composite Procedural Frame with Soft Inner Shadow ──
  const frameCanvas = buildGreetingFrameCanvas(hasPlatformBadge ? platformUpper : "");
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.92)";
  ctx.shadowBlur = 36;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.drawImage(frameCanvas, 0, 0, CANVAS_W, CANVAS_H);
  ctx.restore();

  // If `platform` is empty/not provided, render the crisp ✨ emoji in the top-right badge slot!
  if (!hasPlatformBadge && !hideBadgeCompletely) {
    await renderer.drawText(ctx, "✨", {
      x: 2300,
      y: 126,
      fontSize: 82,
      align: "center",
      baseline: "middle",
      fillStyle: "#ffffff",
    });
  }

  // ── 3) Right-Side Circular Group Avatar (balanced near right edge, zero wasted dead space) ──
  const gcAvCx = 2148;
  const gcAvCy = 468;
  const gcAvR = 200;
  ctx.save();
  ctx.beginPath();
  ctx.arc(gcAvCx, gcAvCy, gcAvR, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  drawCover(ctx, gcAvatarImg, gcAvCx - gcAvR, gcAvCy - gcAvR, gcAvR * 2, gcAvR * 2);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(gcAvCx, gcAvCy, gcAvR, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.restore();

  // ── 4) Left-Side Circular Member Avatar (mathematically centered vertically in cutout y=22..667!) ──
  const memAvCx = 325;
  const memAvCy = 345; // exact vertical midpoint of (22 + 667) / 2
  const memAvR = 212;

  if (memberRing.enabled) {
    const ringR = memAvR + memberRing.gap + memberRing.width / 2;
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(memAvCx, memAvCy, ringR, 0, Math.PI * 2);
    ctx.strokeStyle = resolveCanvasPaint(
      ctx,
      memberRing.color,
      { x: memAvCx - ringR, y: memAvCy - ringR, w: ringR * 2, h: ringR * 2 },
      "#ff0080",
    );
    ctx.lineWidth = memberRing.width;
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.beginPath();
  ctx.arc(memAvCx, memAvCy, memAvR, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  drawCover(ctx, memberAvatarImg, memAvCx - memAvR, memAvCy - memAvR, memAvR * 2, memAvR * 2);
  ctx.restore();

  if (!memberRing.enabled) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(memAvCx, memAvCy, memAvR, 0, Math.PI * 2);
    ctx.strokeStyle = "#101616";
    ctx.lineWidth = 12;
    ctx.stroke();
    ctx.restore();
  }

  // ── 5) Member Name (centered vertically & horizontally in its cutout section, strictly bounded!) ──
  const nameZoneLeft = memAvCx + memAvR + (memberRing.enabled ? memberRing.gap + memberRing.width : 10) + 44;
  const nameZoneRight = 1525; // safely inside diagonal cutout edge (x=1567 at y=410)
  const nameMaxW = Math.max(240, nameZoneRight - nameZoneLeft);
  const nameCx = Math.round((nameZoneLeft + nameZoneRight) / 2);
  const nameCy = 345;

  const fittedName = await fitTextSize(renderer, ctx, rawMemberName, {
    startSize: 112,
    minSize: 58,
    step: 4,
    maxWidth: nameMaxW,
    weight: 800,
    primaryFamily: memberNameFont,
  });

  ctx.save();
  if (nameShadow.enabled && nameShadow.opacity > 0) {
    ctx.shadowColor = applyColorOpacity(nameShadow.color, nameShadow.opacity, "#000000");
    ctx.shadowBlur = nameShadow.blur;
    ctx.shadowOffsetX = nameShadow.offsetX;
    ctx.shadowOffsetY = nameShadow.offsetY;
  }
  const nameFill = resolveCanvasPaint(
    ctx,
    memberNameColor,
    { x: nameCx - fittedName.width / 2, y: nameCy - fittedName.fontSize / 2, w: Math.max(80, fittedName.width), h: fittedName.fontSize },
    "#ffffff",
  );
  await renderer.drawText(ctx, fittedName.text, {
    x: nameCx,
    y: nameCy,
    fontSize: fittedName.fontSize,
    weight: 800,
    primaryFamily: memberNameFont,
    fillStyle: nameFill,
    align: "center",
    baseline: "middle",
    ellipsis: false,
  });
  ctx.restore();

  // ── 6) Bottom-Left Member Count (centered in y=807..905, x=24..720; numeric count rendered bold!) ──
  if (memberCountLabel) {
    const mcCx = 368;
    const mcCy = 856;
    const mcMaxW = 640;
    const fittedMc = await fitTextSize(renderer, ctx, memberCountLabel, {
      startSize: 46,
      minSize: 26,
      step: 2,
      maxWidth: mcMaxW,
      weight: 600,
      primaryFamily: memberCountFont,
    });
    const mcFill = resolveCanvasPaint(
      ctx,
      memberCountColor,
      { x: mcCx - fittedMc.width / 2, y: mcCy - fittedMc.fontSize / 2, w: Math.max(60, fittedMc.width), h: fittedMc.fontSize },
      "#ffffff",
    );

    const numMatch = fittedMc.text.match(/^(\d+)([\s\S]*)$/);
    if (numMatch) {
      const numPart = numMatch[1];
      const restPart = numMatch[2];
      const mNum = await renderer.measure(ctx, numPart, { fontSize: fittedMc.fontSize, weight: 900, primaryFamily: memberCountFont });
      const mRest = restPart ? await renderer.measure(ctx, restPart, { fontSize: fittedMc.fontSize, weight: 500, primaryFamily: memberCountFont }) : { width: 0 };
      const startX = mcCx - (mNum.width + mRest.width) / 2;

      ctx.save();
      ctx.lineJoin = "round";
      await renderer.drawText(ctx, numPart, {
        x: startX,
        y: mcCy,
        fontSize: fittedMc.fontSize,
        weight: 900,
        primaryFamily: memberCountFont,
        fillStyle: mcFill,
        strokeStyle: mcFill,
        lineWidth: Math.max(1.5, fittedMc.fontSize * 0.05),
        align: "left",
        baseline: "middle",
        ellipsis: false,
      });
      ctx.restore();

      if (restPart) {
        await renderer.drawText(ctx, restPart, {
          x: startX + mNum.width,
          y: mcCy,
          fontSize: fittedMc.fontSize,
          weight: 500,
          primaryFamily: memberCountFont,
          fillStyle: mcFill,
          align: "left",
          baseline: "middle",
          ellipsis: false,
        });
      }
    } else {
      await renderer.drawText(ctx, fittedMc.text, {
        x: mcCx,
        y: mcCy,
        fontSize: fittedMc.fontSize,
        weight: 700,
        primaryFamily: memberCountFont,
        fillStyle: mcFill,
        align: "center",
        baseline: "middle",
        ellipsis: false,
      });
    }
  }

  // ── 7) Bottom-Right Community / Group Name (dead-center in x=1220..2340, y=696..888!) ──
  const gcCx = 1780;
  const gcCy = 790;
  const gcMaxW = 1080;
  const fittedGc = await fitTextSize(renderer, ctx, rawGcName, {
    startSize: 78,
    minSize: 42,
    step: 3,
    maxWidth: gcMaxW,
    weight: 700,
    primaryFamily: gcNameFont,
  });
  const gcFill = resolveCanvasPaint(
    ctx,
    gcNameColor,
    { x: gcCx - fittedGc.width / 2, y: gcCy - fittedGc.fontSize / 2, w: Math.max(80, fittedGc.width), h: fittedGc.fontSize },
    "#ffffff",
  );
  await renderer.drawText(ctx, fittedGc.text, {
    x: gcCx,
    y: gcCy,
    fontSize: fittedGc.fontSize,
    weight: 700,
    primaryFamily: gcNameFont,
    fillStyle: gcFill,
    align: "center",
    baseline: "middle",
    ellipsis: false,
  });

  // ── 8) Angled Diagonal `greetingText` (visually balanced higher along diagonal path + bold!) ──
  const greetCx = 1752;
  const greetCy = 398;
  const greetMaxW = 740;
  const fittedGreet = await fitTextSize(renderer, ctx, greetingText, {
    startSize: 118,
    minSize: 56,
    step: 4,
    maxWidth: greetMaxW,
    weight: 900,
    primaryFamily: greetingFont,
  });

  ctx.save();
  ctx.translate(greetCx, greetCy);
  ctx.rotate(CUTOUT_DIAG_ANGLE);
  ctx.lineJoin = "round";
  const greetFill = resolveCanvasPaint(
    ctx,
    greetingColor,
    { x: -fittedGreet.width / 2, y: -fittedGreet.fontSize / 2, w: Math.max(80, fittedGreet.width), h: fittedGreet.fontSize },
    "#ffffff",
  );
  await renderer.drawText(ctx, fittedGreet.text, {
    x: 0,
    y: 0,
    fontSize: fittedGreet.fontSize,
    weight: 900,
    primaryFamily: greetingFont,
    fillStyle: greetFill,
    strokeStyle: greetFill,
    lineWidth: Math.max(3, fittedGreet.fontSize * 0.048),
    align: "center",
    baseline: "middle",
    ellipsis: false,
  });
  ctx.restore();

  await drawWatermark(ctx, renderer, CANVAS_W, CANVAS_H, opts.watermark, { defaultEnabled: true });

  const scaled = resolveScaledDimensions(CANVAS_W, CANVAS_H, opts.quality || "4k", { maxPixels: opts.maxPixels });
  if (scaled.width === CANVAS_W && scaled.height === CANVAS_H) return canvas;
  const out = createCanvas(scaled.width, scaled.height);
  out.getContext("2d").drawImage(canvas, 0, 0, scaled.width, scaled.height);
  return out;
}

export const greeting = createGenerator({
  name: "greeting",
  aliases: ["welcome", "goodbye", "welcomeThumbnail", "goodbyeThumbnail", "greetingThumbnail"],
  category: "cards",
  description: "Community greeting banner with aligned member/group sections, ordinal member count, optional avatar ring & platform badge.",
  defaultVersion: "1",
  versionsMap: { "1": generateThumbnailCore },
  defaults: {
    greetingText: "WELCOME",
    gcName: "Community",
    memberName: "Member",
    memberCount: "1",
    themeColor: "#ffffff",
    platform: "",
    backgroundBlur: 14,
    memberAvatarRing: false,
    memberAvatarRingColor: "rainbow",
    memberNameShadow: true,
    memberNameShadowColor: "#000000",
    quality: "4k",
  },
  schema: {
    greetingText: { type: "string" },
    greetingFont: { type: "string" },
    greetingColor: {},
    gcName: { type: "string" },
    gcNameFont: { type: "string" },
    gcNameColor: {},
    memberName: { type: "string" },
    memberNameFont: { type: "string" },
    memberNameColor: {},
    memberNameShadow: {},
    memberNameShadowColor: {},
    memberNameShadowOpacity: { type: "number", min: 0, max: 1 },
    memberNameShadowBlur: { type: "number", min: 0, max: 80 },
    memberAvatarRing: {},
    memberAvatarRingColor: {},
    memberAvatarRingWidth: { type: "number", min: 4, max: 36 },
    memberCount: {},
    memberCountFont: { type: "string" },
    memberCountColor: {},
    themeColor: {},
    platform: { enum: ["wa", "tg", "none"] },
    gcAvatar: {},
    userAvatar: {},
    background: {},
    backgroundBlur: { type: "number", min: 0, max: 60 },
  },
});

export const welcomeThumbnail = (opts) =>
  opts === undefined ? greeting().greetingText("WELCOME") : greeting({ greetingText: "WELCOME", ...opts });
export const goodbyeThumbnail = (opts) =>
  opts === undefined
    ? greeting().greetingText("GOODBYE").themeColor("#f70c0c")
    : greeting({ greetingText: "GOODBYE", themeColor: "#f70c0c", ...opts });
