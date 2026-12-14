import fs from "node:fs";
import path from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { BUNDLED_SVGS_DIR } from "./paths.js";
import { parsePaintSpec, resolveCanvasPaint } from "./paint.js";

const svgTextCache = new Map();

export function readBundledSvg(filename) {
  if (!svgTextCache.has(filename)) svgTextCache.set(filename, fs.readFileSync(path.join(BUNDLED_SVGS_DIR, filename), "utf8"));
  return svgTextCache.get(filename);
}

export async function renderBundledSvgCanvas(filename, { width, height, tint = null, mutateSvg = null } = {}) {
  let svg = readBundledSvg(filename);
  if (typeof mutateSvg === "function") svg = mutateSvg(svg);
  if (width && height) {
    svg = svg.replace(/<svg\b([^>]*)>/i, (_m, attrs) => {
      const cleaned = attrs.replace(/\bwidth=["'][^"']*["']/gi, "").replace(/\bheight=["'][^"']*["']/gi, "");
      return `<svg${cleaned} width="${Math.round(width)}" height="${Math.round(height)}">`;
    });
  }
  const img = await loadImage(Buffer.from(svg, "utf8"));
  const w = Math.max(16, Math.round(width || img.width || 512));
  const h = Math.max(16, Math.round(height || img.height || 512));
  const c = createCanvas(w, h);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0, w, h);
  if (tint && parsePaintSpec(tint, "transparent").kind !== "none") {
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = resolveCanvasPaint(ctx, tint, { x: 0, y: 0, w, h }, "#ffffff");
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "source-over";
  }
  return c;
}

export async function renderBundledQrCanvas({ size = 512, color = "#111111", background = "transparent" } = {}) {
  const useOriginalGold = String(color || "").trim().toLowerCase() === "gold-metallic";
  const c = await renderBundledSvgCanvas("pikabotz-gold-qr.svg", {
    width: size, height: size, tint: useOriginalGold ? null : color,
  });
  if (parsePaintSpec(background, "transparent").kind === "none") return c;
  const out = createCanvas(size, size);
  const ctx = out.getContext("2d");
  ctx.fillStyle = resolveCanvasPaint(ctx, background, { x: 0, y: 0, w: size, h: size }, "#ffffff");
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(c, 0, 0);
  return out;
}
