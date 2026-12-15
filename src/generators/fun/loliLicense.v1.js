import { createCanvas } from "@napi-rs/canvas";
import { createGenerator } from "../../core/builder.js";
import { resolveScaledDimensions } from "../../core/quality.js";
import { parsePaintSpec, resolveCanvasPaint, resolveSolidFallbackColor } from "../../core/paint.js";
import { drawCover, drawDefaultPersonAvatar, drawFittedImage, loadMediaImage, looksLikeImageInput, roundRectPath } from "../../core/media.js";
import { renderBundledQrCanvas, renderBundledSvgCanvas } from "../../core/svg.js";
import { assertInternetConnection } from "../../core/network.js";
import { fetchWaifuImage } from "../../core/waifu.js";
import { drawWatermark } from "../../core/watermark.js";
import { getSharedRenderer, resolveFontFamily } from "../../renderer/index.js";

const LOGICAL_W = 3840, LOGICAL_H = 2160;
const NET_SOURCE_SIZE = 3464, NET_LINE_PERIOD = 168.15, NET_U_PHASE = 53.68, NET_V_PHASE = 103.1, NET_LINE_WIDTH = 16.25;

function drawNetPattern(ctx, x, y, width, height, color = "rgba(0, 0, 0, 0.14)") {
  const size = NET_SOURCE_SIZE;
  ctx.save(); ctx.translate(x, y); ctx.scale(width / size, height / size);
  ctx.beginPath(); ctx.rect(0, 0, size, size); ctx.clip();
  ctx.beginPath();
  for (let c = -NET_U_PHASE; c <= 2 * size; c += NET_LINE_PERIOD) { ctx.moveTo(0, c); ctx.lineTo(c, 0); }
  for (let d = -size + NET_V_PHASE; d <= size; d += NET_LINE_PERIOD) { ctx.moveTo(Math.max(0, -d), Math.max(0, d)); ctx.lineTo(Math.min(size, size - d), Math.min(size, size + d)); }
  ctx.strokeStyle = color; ctx.lineWidth = NET_LINE_WIDTH; ctx.stroke();
  ctx.restore();
}

function normalize3D(is3DInput) {
  if (!is3DInput) return { enabled: false, rotate: 0, skewX: 0, skewY: 0, scale: 1, depth: 0, edgeThickness: 0, edgeColor: "#94a3b8", bevel: false, elevation: 0 };
  const obj = typeof is3DInput === "object" ? is3DInput : {};
  return {
    enabled: obj.enabled !== false,
    rotate: Number(obj.rotate ?? -9),
    skewX: Number(obj.skewX ?? -0.06),
    skewY: Number(obj.skewY ?? 0.03),
    scale: Math.max(0.45, Math.min(0.95, Number(obj.scale ?? 0.76))),
    depth: Math.max(0, Math.min(48, Number(obj.depth ?? 18))),
    edgeThickness: Math.max(0, Math.min(60, Number(obj.edgeThickness ?? 22))),
    edgeColor: obj.edgeColor ?? ["#9ca3af", "#4b5563", "#1f2937"],
    bevel: obj.bevel !== false,
    elevation: Number(obj.elevation ?? 42),
  };
}

function normalizeGlare(glareInput, is3DEnabled) {
  if (glareInput === false) return { enabled: false };
  if (glareInput === undefined || glareInput === null) {
    return is3DEnabled ? { enabled: true, style: "diagonal", angle: -28, intensity: 0.28, width: 0.34, color: "#ffffff", positionX: 0.35, positionY: 0.28 } : { enabled: false };
  }
  const obj = typeof glareInput === "object" ? glareInput : {};
  return {
    enabled: obj.enabled !== false,
    style: ["diagonal", "radial", "holographic"].includes(String(obj.style || "diagonal").toLowerCase()) ? String(obj.style).toLowerCase() : "diagonal",
    angle: Number(obj.angle ?? -28),
    intensity: Math.max(0, Math.min(1, Number(obj.intensity ?? obj.opacity ?? 0.32))),
    width: Math.max(0.08, Math.min(0.95, Number(obj.width ?? 0.36))),
    color: obj.color || "#ffffff",
    positionX: Math.max(0, Math.min(1, Number(obj.positionX ?? 0.35))),
    positionY: Math.max(0, Math.min(1, Number(obj.positionY ?? 0.28))),
  };
}

function normalizeShadow(shadowInput, is3DEnabled) {
  if (shadowInput === false) return { enabled: false };
  const obj = typeof shadowInput === "object" && shadowInput !== null ? shadowInput : {};
  const enabled = shadowInput !== undefined ? obj.enabled !== false : is3DEnabled;
  return {
    enabled,
    color: resolveSolidFallbackColor(obj.color ?? "rgba(0, 0, 0, 0.58)", "rgba(0, 0, 0, 0.58)"),
    blur: Math.max(0, Math.min(200, Number(obj.blur ?? (is3DEnabled ? 85 : 44)))),
    offsetX: Number(obj.offsetX ?? (is3DEnabled ? -42 : 0)),
    offsetY: Number(obj.offsetY ?? (is3DEnabled ? 58 : 22)),
    groundShadow: obj.groundShadow !== false && is3DEnabled,
  };
}

function drawCardGlare(ctx, x, y, w, h, glare) {
  if (!glare?.enabled || glare.intensity <= 0) return;
  ctx.save();
  if (glare.style === "radial") {
    const gx = x + w * glare.positionX, gy = y + h * glare.positionY, gr = Math.max(w, h) * Math.max(0.35, glare.width * 1.4);
    const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
    grad.addColorStop(0, `rgba(255,255,255,${glare.intensity})`);
    grad.addColorStop(0.45, `rgba(255,255,255,${(glare.intensity * 0.42).toFixed(3)})`);
    grad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = grad; ctx.fillRect(x, y, w, h);
  } else if (glare.style === "holographic") {
    const rad = (glare.angle * Math.PI) / 180, cx = x + w * glare.positionX, cy = y + h * glare.positionY, span = Math.max(w, h) * glare.width;
    const dx = Math.cos(rad) * span, dy = Math.sin(rad) * span;
    const grad = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
    grad.addColorStop(0, "rgba(255,255,255,0)");
    grad.addColorStop(0.25, `rgba(56,189,248,${(glare.intensity * 0.7).toFixed(3)})`);
    grad.addColorStop(0.48, `rgba(255,255,255,${glare.intensity.toFixed(3)})`);
    grad.addColorStop(0.68, `rgba(244,114,182,${(glare.intensity * 0.75).toFixed(3)})`);
    grad.addColorStop(0.85, `rgba(250,204,21,${(glare.intensity * 0.55).toFixed(3)})`);
    grad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.globalCompositeOperation = "screen"; ctx.fillStyle = grad; ctx.fillRect(x, y, w, h);
  } else {
    const rad = (glare.angle * Math.PI) / 180, cx = x + w * glare.positionX, cy = y + h * glare.positionY, span = Math.max(w, h) * glare.width;
    const dx = Math.cos(rad) * span, dy = Math.sin(rad) * span;
    const grad = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
    grad.addColorStop(0, "rgba(255,255,255,0)");
    grad.addColorStop(0.38, "rgba(255,255,255,0.06)");
    grad.addColorStop(0.5, resolveSolidFallbackColor(glare.color, "#ffffff"));
    grad.addColorStop(0.62, "rgba(255,255,255,0.06)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.globalAlpha = glare.intensity; ctx.fillStyle = grad; ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
}

async function renderLoliLicenseV1(opts) {
  const rawLoliInput = opts.loli ?? opts.character ?? opts.photo;
  const isAutoLoli = typeof rawLoliInput === "string" && rawLoliInput.trim().toLowerCase() === "auto";
  if (isAutoLoli) {
    await assertInternetConnection();
  }

  const { scale, width, height } = resolveScaledDimensions(LOGICAL_W, LOGICAL_H, opts.quality, { maxPixels: opts.maxPixels });
  const renderer = await getSharedRenderer({
    ensureFonts: true, ensureApple: true,
    emojiFamily: opts.emojiFamily, emojiFallbackOrder: opts.emojiFallbackOrder, localEmojiDir: opts.localEmojiDir,
  });

  const cfg3D = normalize3D(opts.is3D);
  const cfgGlare = normalizeGlare(opts.glare, cfg3D.enabled);
  const cfgShadow = normalizeShadow(opts.shadow, cfg3D.enabled);

  const bgObj = typeof opts.background === "object" && opts.background !== null && !Buffer.isBuffer(opts.background) && !Array.isArray(opts.background) && !opts.background.colors ? opts.background : null;
  const bgImageSrc = opts.backgroundImage ?? bgObj?.image ?? (looksLikeImageInput(opts.background) ? opts.background : null);
  const bgColorSpec = bgObj?.color ?? (looksLikeImageInput(opts.background) ? "transparent" : (opts.background ?? "transparent"));

  const loadLoliPromise = isAutoLoli
    ? fetchWaifuImage(opts.waifuCategory || "waifu", { checkOnline: false, staticOnly: true })
        .then((res) => loadMediaImage(res.buffer))
        .catch(() => null)
    : loadMediaImage(rawLoliInput);

  const [chipCanvas, stampCanvas, qrCanvas, avatarImg, loliImg, bgImg] = await Promise.all([
    renderBundledSvgCanvas("metallic-emv-chip.svg", { width: Math.max(128, Math.round(360 * scale)), height: Math.max(90, Math.round(250 * scale)) }),
    renderBundledSvgCanvas("loli-bureau-stamp.svg", { width: Math.max(256, Math.round(1000 * scale)), height: Math.max(256, Math.round(1000 * scale)), tint: opts.stampColor ?? "#777777" }),
    renderBundledQrCanvas({ size: Math.max(128, Math.round(380 * scale)), color: opts.qrColor ?? "#111111", background: opts.qrBackground ?? "transparent" }),
    loadMediaImage(opts.avatar),
    loadLoliPromise,
    bgImageSrc ? loadMediaImage(bgImageSrc) : null,
  ]);

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);

  const bgFit = opts.backgroundFit ?? bgObj?.fit ?? "cover";
  const bgPos = opts.backgroundPosition ?? bgObj?.position ?? "center";
  const bgBlur = Number(opts.backgroundBlur ?? bgObj?.blur ?? 0);
  const bgOpacity = opts.backgroundOpacity ?? bgObj?.opacity ?? 1;
  const bgOverlay = opts.backgroundOverlay ?? bgObj?.overlay ?? null;
  const bgRadius = Math.max(0, Number(opts.backgroundRadius ?? bgObj?.radius ?? 0));
  const bgVignette = opts.backgroundVignette ?? bgObj?.vignette ?? false;
  const hasColorBg = parsePaintSpec(bgColorSpec, "transparent").kind !== "none";

  if (hasColorBg || bgImg || bgOverlay || bgVignette) {
    ctx.save();
    if (bgRadius > 0) { roundRectPath(ctx, 0, 0, LOGICAL_W, LOGICAL_H, bgRadius); ctx.clip(); }
    if (hasColorBg) { ctx.fillStyle = resolveCanvasPaint(ctx, bgColorSpec, { x: 0, y: 0, w: LOGICAL_W, h: LOGICAL_H }, "transparent"); ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H); }
    if (bgImg) drawFittedImage(ctx, bgImg, 0, 0, LOGICAL_W, LOGICAL_H, { fit: bgFit, position: bgPos, blur: bgBlur, opacity: bgOpacity });
    if (bgOverlay && parsePaintSpec(bgOverlay, "transparent").kind !== "none") {
      ctx.fillStyle = resolveCanvasPaint(ctx, bgOverlay, { x: 0, y: 0, w: LOGICAL_W, h: LOGICAL_H }, "transparent");
      ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
    }
    if (bgVignette) {
      const vigStrength = typeof bgVignette === "number" ? Math.max(0, Math.min(1, bgVignette)) : 0.45;
      const vig = ctx.createRadialGradient(LOGICAL_W / 2, LOGICAL_H / 2, LOGICAL_H * 0.35, LOGICAL_W / 2, LOGICAL_H / 2, LOGICAL_W * 0.65);
      vig.addColorStop(0, "rgba(0,0,0,0)"); vig.addColorStop(1, `rgba(0,0,0,${vigStrength})`);
      ctx.fillStyle = vig; ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
    }
    ctx.restore();
  }

  if (cfgShadow.enabled && cfgShadow.groundShadow) {
    ctx.save();
    const gGrad = ctx.createRadialGradient(LOGICAL_W / 2 + cfgShadow.offsetX * 0.4, LOGICAL_H * 0.84, 80, LOGICAL_W / 2 + cfgShadow.offsetX * 0.4, LOGICAL_H * 0.84, LOGICAL_W * 0.42);
    gGrad.addColorStop(0, "rgba(0,0,0,0.38)"); gGrad.addColorStop(0.6, "rgba(0,0,0,0.14)"); gGrad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = gGrad;
    ctx.beginPath(); ctx.ellipse(LOGICAL_W / 2 + cfgShadow.offsetX * 0.4, LOGICAL_H * 0.84, LOGICAL_W * 0.40, 140, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  const cardX = 100, cardY = 100, cardW = LOGICAL_W - 200, cardH = LOGICAL_H - 200, radius = Number(opts.cardRadius ?? 100);

  ctx.save();
  if (cfg3D.enabled) {
    ctx.translate(LOGICAL_W / 2, LOGICAL_H / 2 - cfg3D.elevation * 0.5);
    ctx.rotate((cfg3D.rotate * Math.PI) / 180);
    ctx.transform(1, cfg3D.skewY, cfg3D.skewX, 1, 0, 0);
    ctx.scale(cfg3D.scale, cfg3D.scale);
    ctx.translate(-LOGICAL_W / 2, -LOGICAL_H / 2);
  } else if (Number(opts.padding || 0) > 0) {
    const pad = Math.min(320, Number(opts.padding));
    const s = Math.min((LOGICAL_W - pad * 2) / LOGICAL_W, (LOGICAL_H - pad * 2) / LOGICAL_H);
    ctx.translate(LOGICAL_W / 2, LOGICAL_H / 2); ctx.scale(s, s); ctx.translate(-LOGICAL_W / 2, -LOGICAL_H / 2);
  }

  if (cfgShadow.enabled) {
    ctx.save();
    ctx.shadowColor = cfgShadow.color; ctx.shadowBlur = cfgShadow.blur; ctx.shadowOffsetX = cfgShadow.offsetX; ctx.shadowOffsetY = cfgShadow.offsetY;
    roundRectPath(ctx, cardX, cardY, cardW, cardH, radius); ctx.fillStyle = "#111827"; ctx.fill();
    ctx.restore();
  }

  if (cfg3D.enabled && cfg3D.edgeThickness > 0) {
    const steps = Math.max(4, Math.min(28, Math.round(cfg3D.depth || 16)));
    const dxTotal = -Math.round(cfg3D.edgeThickness * 0.85), dyTotal = Math.round(cfg3D.edgeThickness * 1.15);
    for (let s = steps; s >= 1; s--) {
      const t = s / steps;
      ctx.save();
      roundRectPath(ctx, cardX + dxTotal * t, cardY + dyTotal * t, cardW, cardH, radius);
      ctx.fillStyle = resolveCanvasPaint(ctx, cfg3D.edgeColor, { x: cardX, y: cardY, w: cardW, h: cardH }, "#64748b");
      ctx.fill();
      ctx.restore();
    }
  }

  roundRectPath(ctx, cardX, cardY, cardW, cardH, radius);
  ctx.fillStyle = resolveCanvasPaint(ctx, opts.cardColor ?? "#E6E7E9", { x: cardX, y: cardY, w: cardW, h: cardH }, "#E6E7E9");
  ctx.fill();

  ctx.save();
  ctx.clip();

  const layout = { cardLeft: 100, imageLeft: LOGICAL_W - 1750, panelTop: 200, panelBottom: 1760, footerTop: 1760, footerHeight: 300 };
  const panelCenterX = (layout.cardLeft + layout.imageLeft) / 2;
  const panelCenterY = (layout.panelTop + layout.panelBottom) / 2;

  drawNetPattern(ctx, 0, 120, LOGICAL_W - 1700, LOGICAL_H - 400, opts.meshColor ?? "rgba(0,0,0,0.14)");

  const avatarX = 150, avatarY = 240, avatarW = 400, avatarH = 400, avatarR = 30;
  ctx.save(); roundRectPath(ctx, avatarX, avatarY, avatarW, avatarH, avatarR); ctx.clip();
  if (avatarImg) drawCover(ctx, avatarImg, avatarX, avatarY, avatarW, avatarH);
  else drawDefaultPersonAvatar(ctx, avatarX, avatarY, avatarW, avatarH);
  ctx.restore();
  ctx.save(); roundRectPath(ctx, avatarX, avatarY, avatarW, avatarH, avatarR); ctx.lineWidth = 10;
  ctx.strokeStyle = resolveCanvasPaint(ctx, opts.accentColor ?? "#000000", { x: avatarX, y: avatarY, w: avatarW, h: avatarH }, "#000000");
  ctx.stroke(); ctx.restore();

  ctx.save(); ctx.translate(200, 1500); ctx.rotate(Math.PI / 2);
  ctx.drawImage(chipCanvas, -600, -210, 310, 225); ctx.restore();

  ctx.fillStyle = resolveCanvasPaint(ctx, opts.barColor ?? "#000000", { x: cardX, y: cardY, w: cardW, h: cardH }, "#000000");
  ctx.fillRect(100, 100, LOGICAL_W, 100);
  ctx.fillRect(100, LOGICAL_H - 400, LOGICAL_W, 500);
  ctx.fillRect(LOGICAL_W - 350, 100, 250, LOGICAL_H - 200);

  const inkColor = resolveCanvasPaint(ctx, opts.textColor ?? "#000000", { x: 100, y: 200, w: 1900, h: 1500 }, "#000000");
  const panelMaxW = Math.max(400, layout.imageLeft - layout.cardLeft - 140);

  // Bureau Branding (rendered via UnicodeRenderer for full Unicode + Emoji support)
  await renderer.drawText(ctx, String(opts.bureauTitle ?? "Loli Bureau of Inquiry"), {
    x: panelCenterX, y: 260, fontSize: 50, weight: 700, primaryFamily: "SF-Pro",
    fillStyle: inkColor, align: "center", baseline: "alphabetic", maxWidth: panelMaxW - 480,
  });
  await renderer.drawText(ctx, String(opts.bureauCode ?? "LBI"), {
    x: panelCenterX, y: 480, fontSize: 210, weight: 900, primaryFamily: "ArchivoBlack-Regular",
    fillStyle: inkColor, align: "center", baseline: "alphabetic", maxWidth: panelMaxW - 480,
  });
  await renderer.drawText(ctx, String(opts.since ?? "since 1969"), {
    x: panelCenterX, y: 550, fontSize: 50, weight: 700, primaryFamily: "SF-Pro",
    fillStyle: inkColor, align: "center", baseline: "alphabetic", maxWidth: panelMaxW - 480,
  });

  ctx.save(); ctx.globalAlpha = Number(opts.stampOpacity ?? 0.13);
  ctx.drawImage(stampCanvas, panelCenterX - 500, panelCenterY - 500, 1000, 1000); ctx.restore();

  const dataFont = resolveFontFamily(opts.font || "ocr", "OCR-A");
  const nameFont = resolveFontFamily(opts.nameFont || "sf-pro", "SF-Pro");
  const fieldRightBound = layout.imageLeft - 80;

  const drawFittedDataField = async (label, value, y, { x = 500, valueFont = dataFont, valueWeight = 700, alpha = 1, maxRight = fieldRightBound } = {}) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    const drawnLabel = await renderer.drawText(ctx, label, {
      x, y, fontSize: 96, weight: 700, primaryFamily: dataFont, fillStyle: inkColor, align: "left", baseline: "alphabetic",
    });
    const valStartX = drawnLabel.endX;
    const valMaxW = Math.max(140, maxRight - valStartX);
    const valStr = String(value ?? "");
    let valSize = 96;
    const m = await renderer.measure(ctx, valStr, { fontSize: valSize, weight: valueWeight, primaryFamily: valueFont });
    if (m.width > valMaxW && m.width > 0) valSize = Math.max(22, Math.floor(valSize * (valMaxW / m.width)));
    await renderer.drawText(ctx, valStr, {
      x: valStartX, y, fontSize: valSize, weight: valueWeight, primaryFamily: valueFont,
      fillStyle: inkColor, align: "left", baseline: "alphabetic", maxWidth: valMaxW,
    });
    ctx.restore();
  };

  await drawFittedDataField("name : ", String(opts.name ?? "PikaBotz"), 830, { valueFont: nameFont, valueWeight: 600 });
  await drawFittedDataField("sex : ", String(opts.sex ?? "weeb").toUpperCase(), 950);
  await drawFittedDataField("birthday : ", String(opts.birthday ?? "03/11/2005"), 1070);
  await drawFittedDataField("access : ", String(opts.level ?? "Cuddles And Kisses").toUpperCase(), 1190);
  await drawFittedDataField("limit : ", String(opts.limit ?? "unlimited").toUpperCase(), 1310);
  await drawFittedDataField("ID ", String(opts.id ?? "000001"), 1600, { x: 370, alpha: 0.52, maxRight: 1620 });

  // Secondary Labels (rendered via UnicodeRenderer)
  await renderer.drawText(ctx, String(opts.disclaimer ?? "For Certified Use Only"), {
    x: panelCenterX, y: 1735, fontSize: 44, weight: 700, primaryFamily: "SF-Pro",
    fillStyle: "#777777", align: "center", baseline: "alphabetic", maxWidth: panelMaxW,
  });
  await renderer.drawText(ctx, String(opts.issuerLine1 ?? "PikaBotz"), {
    x: 200, y: 1570, fontSize: 34, weight: 700, primaryFamily: "SF-Pro",
    fillStyle: inkColor, align: "left", baseline: "alphabetic", maxWidth: 165,
  });
  await renderer.drawText(ctx, String(opts.issuerLine2 ?? "Inc."), {
    x: 200, y: 1606, fontSize: 34, weight: 700, primaryFamily: "SF-Pro",
    fillStyle: inkColor, align: "left", baseline: "alphabetic", maxWidth: 165,
  });

  // Footer Slogan (measured & drawn via UnicodeRenderer)
  const slogan = String(opts.bannerText ?? "LICENSE TO HAVE LOLIS");
  const maxFooterW = LOGICAL_W - 440, maxFooterH = layout.footerHeight - 48;
  let fSize = 340;
  const fm = await renderer.measure(ctx, slogan, { fontSize: fSize, weight: 400, primaryFamily: "ArchivoBlack-Regular" });
  const fh = Math.max(1, (fm.ascent || fSize * 0.78) + (fm.descent || fSize * 0.16));
  fSize = Math.max(36, Math.floor(fSize * Math.min(maxFooterW / Math.max(1, fm.width), maxFooterH / fh)));
  const bannerFill = resolveCanvasPaint(
    ctx,
    opts.bannerTextColor ?? "#ffffff",
    { x: 200, y: layout.footerTop, w: maxFooterW, h: layout.footerHeight },
    "#ffffff",
  );
  await renderer.drawText(ctx, slogan, {
    x: LOGICAL_W / 2, y: layout.footerTop + layout.footerHeight / 2, fontSize: fSize, weight: 400,
    primaryFamily: "ArchivoBlack-Regular", fillStyle: bannerFill, align: "center", baseline: "middle", maxWidth: maxFooterW,
  });

  ctx.drawImage(qrCanvas, 1645, 1345, 355, 355);

  const ix = layout.imageLeft, iy = 200, iw = 1560, ih = 1560;
  ctx.save(); roundRectPath(ctx, ix, iy, iw, ih, 50); ctx.clip();
  if (loliImg) drawCover(ctx, loliImg, ix, iy, iw, ih);
  else {
    const ph = ctx.createLinearGradient(ix, iy, ix + iw, iy + ih);
    ph.addColorStop(0, "#1e1b4b"); ph.addColorStop(0.5, "#6d28d9"); ph.addColorStop(1, "#ec4899");
    ctx.fillStyle = ph; ctx.fillRect(ix, iy, iw, ih);
    drawDefaultPersonAvatar(ctx, ix + iw * 0.25, iy + ih * 0.25, iw * 0.5, ih * 0.5, {
      background: "rgba(255,255,255,0.14)", silhouetteColor: "rgba(255,255,255,0.85)", clipCircle: true,
    });
  }
  ctx.restore();

  drawCardGlare(ctx, cardX, cardY, cardW, cardH, cfgGlare);
  if (cfg3D.enabled && cfg3D.bevel) {
    ctx.save(); roundRectPath(ctx, cardX + 3, cardY + 3, cardW - 6, cardH - 6, radius - 2);
    const bev = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
    bev.addColorStop(0, "rgba(255,255,255,0.72)"); bev.addColorStop(0.45, "rgba(255,255,255,0.14)"); bev.addColorStop(1, "rgba(15,23,42,0.35)");
    ctx.strokeStyle = bev; ctx.lineWidth = 8; ctx.stroke(); ctx.restore();
  }

  ctx.restore();
  ctx.restore();

  await drawWatermark(ctx, renderer, LOGICAL_W, LOGICAL_H, opts.watermark, { defaultEnabled: true });
  return canvas;
}

export const loliLicense = createGenerator({
  name: "loliLicense",
  aliases: ["lolilice"],
  category: "fun",
  description: "Customizable Loli License ID card with bundled vector EMV chip/QR/seal, deep background options, real 3D tilt/extrusion, glare & shadow.",
  defaultVersion: "1",
  versionsMap: { "1": renderLoliLicenseV1 },
  defaults: { name: "PikaBotz", sex: "weeb", limit: "unlimited", level: "Cuddles And Kisses", birthday: "03/11/2005", id: "000001", background: "transparent", is3D: false, quality: "4k" },
  schema: {
    name: { type: "string" }, sex: { type: "string" }, limit: { type: "string" }, level: { type: "string" }, birthday: { type: "string" }, id: { type: "string" },
    avatar: {}, loli: {}, waifuCategory: { type: "string" }, is3D: {}, glare: {}, shadow: {},
    background: {}, backgroundImage: {}, backgroundFit: { type: "string" }, backgroundPosition: { type: "string" },
    backgroundBlur: { type: "number", min: 0, max: 48 }, backgroundOpacity: { type: "number", min: 0, max: 1 },
    backgroundOverlay: {}, backgroundRadius: { type: "number", min: 0, max: 200 }, backgroundVignette: {},
    padding: { type: "number", min: 0, max: 320 }, cardColor: {}, barColor: {}, textColor: {}, meshColor: {},
    stampColor: {}, stampOpacity: { type: "number", min: 0, max: 1 }, qrColor: {}, qrBackground: {},
    bannerText: { type: "string" }, bannerTextColor: {}, bureauTitle: { type: "string" }, bureauCode: { type: "string" },
    since: { type: "string" }, disclaimer: { type: "string" }, issuerLine1: { type: "string" }, issuerLine2: { type: "string" },
  },
});
