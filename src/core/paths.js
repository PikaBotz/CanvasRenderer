import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PACKAGE_ROOT = path.resolve(__dirname, "..", "..");
export const ASSETS_DIR = path.join(PACKAGE_ROOT, "assets");
export const BUNDLED_FONTS_DIR = path.join(ASSETS_DIR, "fonts");
export const BUNDLED_DEFAULTS_DIR = path.join(ASSETS_DIR, "defaults");
export const BUNDLED_SVGS_DIR = path.join(ASSETS_DIR, "svgs");

export const DEFAULT_CACHE_DIR = path.join(
  process.env.CANVAS_RENDERER_CACHE_DIR || path.join(os.tmpdir(), "pikabotz-canvas-renderer"),
);
export const DEFAULT_FONTS_CACHE_DIR = path.join(DEFAULT_CACHE_DIR, "fonts");
export const DEFAULT_EMOJI_CACHE_DIR = path.join(DEFAULT_CACHE_DIR, "emoji");
