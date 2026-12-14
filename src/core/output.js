import fs from "node:fs/promises";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { getConfig } from "./config.js";
import { resolveCanvasPaint } from "./paint.js";

export const SUPPORTED_FORMATS = Object.freeze(["png", "jpg", "jpeg", "webp"]);

export function normalizeFormat(format, outputPath = null) {
  let raw = String(format || "").trim().toLowerCase();
  if (!raw && typeof outputPath === "string" && outputPath.trim()) {
    const ext = path.extname(outputPath.trim()).toLowerCase().replace(/^\./, "");
    if (SUPPORTED_FORMATS.includes(ext)) raw = ext;
  }
  if (!raw) raw = String(getConfig().defaultFormat || "png").toLowerCase();
  if (raw === "jpg") return "jpeg";
  return ["png", "jpeg", "webp"].includes(raw) ? raw : "png";
}

export async function encodeCanvas(canvas, { format = "png", encodeQuality, matteColor = "#ffffff", output = null } = {}) {
  const fmt = normalizeFormat(format, output);
  const q = Math.max(1, Math.min(100, Math.round(Number(encodeQuality ?? getConfig().defaultEncodeQuality ?? 92))));
  let targetCanvas = canvas;
  if (fmt === "jpeg") {
    const matte = createCanvas(canvas.width, canvas.height);
    const mctx = matte.getContext("2d");
    mctx.fillStyle = resolveCanvasPaint(mctx, matteColor || "#ffffff", { x: 0, y: 0, w: canvas.width, h: canvas.height }, "#ffffff");
    mctx.fillRect(0, 0, canvas.width, canvas.height);
    mctx.drawImage(canvas, 0, 0);
    targetCanvas = matte;
  }
  let buffer;
  if (fmt === "jpeg") buffer = await targetCanvas.encode("jpeg", q);
  else if (fmt === "webp") buffer = await targetCanvas.encode("webp", q);
  else buffer = await targetCanvas.encode("png");

  if (typeof output === "string" && output.trim()) {
    const absPath = path.resolve(output.trim());
    await fs.mkdir(path.dirname(absPath), { recursive: true });
    const tmpPath = path.join(path.dirname(absPath), `.${path.basename(absPath)}.${process.pid}.${Date.now()}.tmp`);
    try {
      await fs.writeFile(tmpPath, buffer);
      await fs.rename(tmpPath, absPath);
    } catch (err) {
      await fs.rm(tmpPath, { force: true }).catch(() => {});
      throw err;
    }
    return { buffer, path: absPath, format: fmt === "jpeg" ? "jpg" : fmt, width: canvas.width, height: canvas.height, bytes: buffer.length };
  }
  return buffer;
}
