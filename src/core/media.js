import fs from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { getConfig, getLogger } from "./config.js";
import { resolveCanvasPaint } from "./paint.js";

export function isSafeRemoteUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || "").trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!host) return false;
    if (["localhost", "0.0.0.0", "::1", "::", "metadata.google.internal"].includes(host) || host.endsWith(".local") || host.endsWith(".internal")) return false;
    if (/^(?:127\.|10\.|169\.254\.|192\.168\.)/.test(host)) return false;
    const m172 = host.match(/^172\.(\d+)\./);
    if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return false;
    if (/^(?:fc|fd|fe80)/i.test(host)) return false;
    return true;
  } catch { return false; }
}

export function looksLikeImageInput(val) {
  if (!val) return false;
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) return true;
  if (typeof val === "object" && val.width && val.height) return true;
  if (typeof val === "string") {
    const s = val.trim();
    return /^https?:\/\//i.test(s) || /^data:image\//i.test(s) || /\.(?:png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(s);
  }
  return false;
}

export async function loadMediaImage(input, { fallbackPath = null, timeoutMs = 12_000 } = {}) {
  const cfg = getConfig();
  const candidates = [input, fallbackPath].filter((x) => x !== null && x !== undefined && x !== "");
  for (const src of candidates) {
    try {
      if (Buffer.isBuffer(src) || src instanceof Uint8Array) {
        const buf = Buffer.isBuffer(src) ? src : Buffer.from(src);
        if (buf.length >= 16) return await loadImage(buf);
        continue;
      }
      if (typeof src === "object" && src.width && src.height) return src;
      if (typeof src === "string") {
        const s = src.trim();
        if (!s) continue;
        if (/^data:image\/[^;]+;base64,/i.test(s)) {
          const buf = Buffer.from(s.slice(s.indexOf(",") + 1), "base64");
          if (buf.length >= 16) return await loadImage(buf);
          continue;
        }
        if (/^https?:\/\//i.test(s)) {
          if (!isSafeRemoteUrl(s)) { getLogger().warn(`Blocked unsafe remote image URL: ${s}`, { label: "[MEDIA]" }); continue; }
          const res = await fetch(encodeURI(s), {
            headers: { Accept: "image/*,*/*;q=0.8", "User-Agent": "PikaBotz-CanvasRenderer/1.0" },
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!res.ok) continue;
          const cl = Number(res.headers.get("content-length") || 0);
          if (cl > cfg.maxRemoteImageBytes) continue;
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length >= 16 && buf.length <= cfg.maxRemoteImageBytes) return await loadImage(buf);
          continue;
        }
        if (cfg.allowLocalFiles && fs.existsSync(s)) return await loadImage(s);
      }
    } catch (err) {
      getLogger().debug(`loadMediaImage failed: ${err?.message || err}`, { label: "[MEDIA]" });
    }
  }
  return null;
}

export function drawDefaultPersonAvatar(ctx, x, y, w, h, { background = ["#64748b", "#334155"], silhouetteColor = "#e2e8f0", clipCircle = false } = {}) {
  ctx.save();
  ctx.beginPath();
  if (clipCircle) ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) / 2, 0, Math.PI * 2);
  else ctx.rect(x, y, w, h);
  ctx.clip();

  ctx.fillStyle = resolveCanvasPaint(ctx, background, { x, y, w, h }, "#475569");
  ctx.fillRect(x, y, w, h);
  const sheen = ctx.createRadialGradient(x + w * 0.35, y + h * 0.2, 0, x + w * 0.5, y + h * 0.5, Math.max(w, h) * 0.7);
  sheen.addColorStop(0, "rgba(255,255,255,0.16)");
  sheen.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, w, h);

  const cx = x + w / 2, s = Math.min(w, h);
  ctx.fillStyle = resolveCanvasPaint(ctx, silhouetteColor, { x, y, w, h }, "#e2e8f0");
  ctx.beginPath();
  ctx.arc(cx, y + h * 0.36, s * 0.19, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, y + h * 0.94, s * 0.36, s * 0.31, 0, Math.PI, Math.PI * 2);
  ctx.lineTo(cx + s * 0.36, y + h * 1.05);
  ctx.lineTo(cx - s * 0.36, y + h * 1.05);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawDefaultGroupAvatar(ctx, x, y, w, h, { background = ["#4f46e5", "#1e1b4b"], silhouetteColor = "#f1f5f9", sideColor = "rgba(226, 232, 240, 0.68)", clipCircle = false } = {}) {
  ctx.save();
  ctx.beginPath();
  if (clipCircle) ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) / 2, 0, Math.PI * 2);
  else ctx.rect(x, y, w, h);
  ctx.clip();

  ctx.fillStyle = resolveCanvasPaint(ctx, background, { x, y, w, h }, "#312e81");
  ctx.fillRect(x, y, w, h);

  const cx = x + w / 2, s = Math.min(w, h);
  ctx.fillStyle = resolveCanvasPaint(ctx, sideColor, { x, y, w, h }, "rgba(226,232,240,0.68)");
  for (const dir of [-1, 1]) {
    const sx = cx + dir * s * 0.25;
    ctx.beginPath();
    ctx.arc(sx, y + h * 0.41, s * 0.125, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(sx, y + h * 0.92, s * 0.22, s * 0.24, 0, Math.PI, Math.PI * 2);
    ctx.lineTo(sx + s * 0.22, y + h * 1.05);
    ctx.lineTo(sx - s * 0.22, y + h * 1.05);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = "rgba(15, 23, 42, 0.28)";
  ctx.beginPath();
  ctx.arc(cx, y + h * 0.35, s * 0.175, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, y + h * 0.94, s * 0.31, s * 0.285, 0, Math.PI, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = resolveCanvasPaint(ctx, silhouetteColor, { x, y, w, h }, "#f1f5f9");
  ctx.beginPath();
  ctx.arc(cx, y + h * 0.35, s * 0.155, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, y + h * 0.95, s * 0.285, s * 0.265, 0, Math.PI, Math.PI * 2);
  ctx.lineTo(cx + s * 0.285, y + h * 1.05);
  ctx.lineTo(cx - s * 0.285, y + h * 1.05);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function createDefaultAvatarCanvas(size = 512, { type = "person", background, silhouetteColor } = {}) {
  const c = createCanvas(size, size);
  const ctx = c.getContext("2d");
  const t = String(type || "person").toLowerCase();
  if (["group", "channel", "community", "multi"].includes(t)) {
    drawDefaultGroupAvatar(ctx, 0, 0, size, size, { ...(background ? { background } : {}), ...(silhouetteColor ? { silhouetteColor } : {}) });
  } else {
    drawDefaultPersonAvatar(ctx, 0, 0, size, size, { ...(background ? { background } : {}), ...(silhouetteColor ? { silhouetteColor } : {}) });
  }
  return c;
}

export function roundRectPath(ctx, x, y, w, h, r) {
  const rad = typeof r === "number" ? { tl: r, tr: r, br: r, bl: r } : { tl: r?.tl || 0, tr: r?.tr || 0, br: r?.br || 0, bl: r?.bl || 0 };
  const maxR = Math.min(w / 2, h / 2);
  const tl = Math.min(rad.tl, maxR), tr = Math.min(rad.tr, maxR), br = Math.min(rad.br, maxR), bl = Math.min(rad.bl, maxR);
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

export function drawCover(ctx, img, x, y, w, h, position = "center") {
  const iw = img.width || w, ih = img.height || h;
  const srcRatio = iw / ih, dstRatio = w / h;
  const pos = String(position || "center").toLowerCase();
  let sx = 0, sy = 0, sw = iw, sh = ih;
  if (srcRatio > dstRatio) { sw = ih * dstRatio; sx = pos === "left" ? 0 : pos === "right" ? iw - sw : (iw - sw) / 2; }
  else { sh = iw / dstRatio; sy = pos === "top" ? 0 : pos === "bottom" ? ih - sh : (ih - sh) / 2; }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

export function drawFittedImage(ctx, img, x, y, w, h, { fit = "cover", position = "center", blur = 0, opacity = 1 } = {}) {
  const f = String(fit || "cover").toLowerCase();
  const safeBlur = Math.max(0, Math.min(48, Number(blur) || 0));
  const safeOpacity = Math.max(0, Math.min(1, Number.isFinite(Number(opacity)) ? Number(opacity) : 1));
  const pad = safeBlur > 0 ? Math.ceil(safeBlur * 2) : 0;
  ctx.save();
  ctx.globalAlpha *= safeOpacity;
  if (safeBlur > 0) ctx.filter = `blur(${safeBlur}px)`;
  if (f === "stretch" || f === "fill") ctx.drawImage(img, x - pad, y - pad, w + pad * 2, h + pad * 2);
  else if (f === "contain") {
    const iw = img.width || w, ih = img.height || h, ratio = Math.min(w / iw, h / ih);
    ctx.drawImage(img, x + (w - iw * ratio) / 2, y + (h - ih * ratio) / 2, iw * ratio, ih * ratio);
  } else drawCover(ctx, img, x - pad, y - pad, w + pad * 2, h + pad * 2, position);
  ctx.restore();
}
