export const NAMED_GRADIENTS = Object.freeze({
  rainbow: Object.freeze({ type: "linear", angle: 135, colors: ["#ff004c", "#ff7a00", "#ffd600", "#00e676", "#00b0ff", "#7c4dff", "#ff2cdf"] }),
  sunset: Object.freeze({ type: "linear", angle: 135, colors: ["#ff512f", "#f09819", "#ff2a85"] }),
  ocean: Object.freeze({ type: "linear", angle: 135, colors: ["#00c6ff", "#0072ff"] }),
  neon: Object.freeze({ type: "linear", angle: 135, colors: ["#00f5a0", "#00d9f5", "#a855f7"] }),
  gold: Object.freeze({ type: "linear", angle: 135, colors: ["#fef08a", "#f59e0b", "#d97706"] }),
  holo: Object.freeze({ type: "linear", angle: 135, colors: ["#c084fc", "#38bdf8", "#f472b6", "#facc15"] }),
  aurora: Object.freeze({ type: "linear", angle: 135, colors: ["#22d3ee", "#818cf8", "#ec4899"] }),
  fire: Object.freeze({ type: "linear", angle: 135, colors: ["#ff416c", "#ff4b2b", "#facc15"] }),
  midnight: Object.freeze({ type: "linear", angle: 135, colors: ["#0f172a", "#1e1b4b", "#312e81"] }),
  emerald: Object.freeze({ type: "linear", angle: 135, colors: ["#10b981", "#059669", "#047857"] }),
  disney: Object.freeze({ type: "linear", angle: 180, colors: ["#07012d", "#3e319b"] }),
  studio: Object.freeze({ type: "linear", angle: 135, colors: ["#0f172a", "#1e293b", "#0b1120"] }),
  pastel: Object.freeze({ type: "linear", angle: 135, colors: ["#fbcfe8", "#ddd6fe", "#bae6fd"] }),
});

function splitColorList(str) {
  const parts = []; let cur = ""; let depth = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && ch === ",") { if (cur.trim()) parts.push(cur.trim()); cur = ""; continue; }
    if (depth === 0 && ch === "-" && str[i + 1] === ">") { if (cur.trim()) parts.push(cur.trim()); cur = ""; i++; continue; }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

export function parsePaintSpec(spec, fallback = "#ffffff") {
  if (spec === null || spec === undefined || spec === "") return parsePaintSpec(fallback, "#ffffff");
  if (Array.isArray(spec)) {
    const colors = spec.map((c) => String(c || "").trim()).filter(Boolean);
    if (colors.length === 0) return parsePaintSpec(fallback, "#ffffff");
    if (colors.length === 1) return parsePaintSpec(colors[0], fallback);
    return { kind: "gradient", type: "linear", angle: 135, colors, stops: null };
  }
  if (typeof spec === "object") {
    if (Array.isArray(spec.colors) && spec.colors.length >= 2) {
      return {
        kind: "gradient",
        type: spec.type === "radial" ? "radial" : "linear",
        angle: Number.isFinite(Number(spec.angle)) ? Number(spec.angle) : 135,
        colors: spec.colors.map(String),
        stops: Array.isArray(spec.stops) ? spec.stops.map(Number) : null,
      };
    }
    if (typeof spec.color === "string") return parsePaintSpec(spec.color, fallback);
    return parsePaintSpec(fallback, "#ffffff");
  }
  const raw = String(spec).trim();
  const low = raw.toLowerCase();
  if (!raw) return parsePaintSpec(fallback, "#ffffff");
  if (low === "transparent" || low === "none") return { kind: "none", color: "transparent" };
  if (NAMED_GRADIENTS[low]) {
    const g = NAMED_GRADIENTS[low];
    return { kind: "gradient", type: g.type, angle: g.angle, colors: [...g.colors], stops: null };
  }
  const fnMatch = raw.match(/^(linear|radial)\s*\((.+)\)$/i);
  if (fnMatch) {
    const type = fnMatch[1].toLowerCase();
    const tokens = splitColorList(fnMatch[2]);
    let angle = 135;
    if (tokens.length > 1 && /^-?\d+(?:\.\d+)?(?:deg)?$/i.test(tokens[0])) angle = Number.parseFloat(tokens.shift());
    if (tokens.length >= 2) return { kind: "gradient", type, angle, colors: tokens, stops: null };
    if (tokens.length === 1) return { kind: "solid", color: tokens[0] };
  }
  if (raw.includes("->") || (raw.includes(",") && !/^(?:rgba?|hsla?)\s*\(/i.test(raw))) {
    const list = splitColorList(raw);
    if (list.length >= 2) return { kind: "gradient", type: "linear", angle: 135, colors: list, stops: null };
  }
  return { kind: "solid", color: raw };
}

export function resolveCanvasPaint(ctx, spec, box, fallback = "#ffffff") {
  const parsed = parsePaintSpec(spec, fallback);
  if (parsed.kind === "none") return "transparent";
  if (parsed.kind === "solid") return parsed.color;
  const x = Number(box?.x || 0), y = Number(box?.y || 0);
  const w = Math.max(1, Number(box?.w || 100)), h = Math.max(1, Number(box?.h || 100));
  let grad;
  if (parsed.type === "radial") {
    grad = ctx.createRadialGradient(x + w / 2, y + h / 2, 0, x + w / 2, y + h / 2, Math.max(w, h) * 0.65);
  } else {
    // Standard CSS linear-gradient angle convention: 0deg=up, 90deg=right, 135deg=down-right, 180deg=top-to-bottom
    const deg = Number.isFinite(Number(parsed.angle)) ? Number(parsed.angle) : 135;
    const rad = ((deg - 90) * Math.PI) / 180;
    const dx = Math.cos(rad), dy = Math.sin(rad);
    const cx = x + w / 2, cy = y + h / 2;
    const halfLen = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
    grad = ctx.createLinearGradient(cx - dx * halfLen, cy - dy * halfLen, cx + dx * halfLen, cy + dy * halfLen);
  }
  const count = parsed.colors.length;
  for (let i = 0; i < count; i++) {
    const stop = parsed.stops && Number.isFinite(parsed.stops[i])
      ? Math.max(0, Math.min(1, parsed.stops[i]))
      : count === 1 ? 0 : i / (count - 1);
    try { grad.addColorStop(stop, parsed.colors[i]); } catch { grad.addColorStop(stop, fallback); }
  }
  return grad;
}

export function resolveSolidFallbackColor(spec, fallback = "rgba(0, 0, 0, 0.28)") {
  const parsed = parsePaintSpec(spec, fallback);
  if (parsed.kind === "solid") return parsed.color;
  if (parsed.kind === "gradient" && parsed.colors.length > 0) return parsed.colors[0];
  return fallback;
}

const NAMED_RGB = Object.freeze({
  black: [0, 0, 0],
  white: [255, 255, 255],
  red: [239, 68, 68],
  green: [34, 197, 94],
  blue: [59, 130, 246],
  yellow: [250, 204, 21],
  cyan: [34, 211, 238],
  magenta: [236, 72, 153],
  pink: [255, 3, 129],
  orange: [249, 115, 22],
  purple: [168, 85, 247],
});

export function applyColorOpacity(spec, opacity = 1, fallback = "#000000") {
  const op = Math.max(0, Math.min(1, Number.isFinite(Number(opacity)) ? Number(opacity) : 1));
  const raw = resolveSolidFallbackColor(spec, fallback).trim();
  const low = raw.toLowerCase();
  if (low === "transparent" || low === "none" || op <= 0) return "rgba(0, 0, 0, 0)";

  const hex = low.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
    const r = Number.parseInt(h.slice(0, 2), 16);
    const g = Number.parseInt(h.slice(2, 4), 16);
    const b = Number.parseInt(h.slice(4, 6), 16);
    const baseA = h.length === 8 ? Number.parseInt(h.slice(6, 8), 16) / 255 : 1;
    return `rgba(${r}, ${g}, ${b}, ${+(baseA * op).toFixed(3)})`;
  }

  const rgb = low.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (rgb) {
    const baseA = rgb[4] !== undefined ? Number(rgb[4]) : 1;
    return `rgba(${Math.round(Number(rgb[1]))}, ${Math.round(Number(rgb[2]))}, ${Math.round(Number(rgb[3]))}, ${+(baseA * op).toFixed(3)})`;
  }

  if (NAMED_RGB[low]) {
    const [r, g, b] = NAMED_RGB[low];
    return `rgba(${r}, ${g}, ${b}, ${+op.toFixed(3)})`;
  }

  return raw;
}

export function isDarkPaint(spec) {
  const col = resolveSolidFallbackColor(spec, "#ffffff").trim().toLowerCase();
  if (["black", "navy", "midnightblue", "darkslategray", "charcoal"].includes(col)) return true;
  if (["white", "ivory", "snow", "whitesmoke"].includes(col)) return false;
  const hex = col.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    const r = Number.parseInt(h.slice(0, 2), 16), g = Number.parseInt(h.slice(2, 4), 16), b = Number.parseInt(h.slice(4, 6), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.48;
  }
  const rgb = col.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgb) return (0.299 * Number(rgb[1]) + 0.587 * Number(rgb[2]) + 0.114 * Number(rgb[3])) / 255 < 0.48;
  return false;
}

const PRESET_THEME_PALETTES = Object.freeze({
  gold: Object.freeze({
    lightest: "#fef9c3",
    light: "#fef08a",
    bright: "#fde047",
    primary: "#facc15",
    deep: "#f59e0b",
    accent: "#ea580c",
    dark: "#92400e",
    rgb: "250, 204, 21",
    deepRgb: "245, 158, 11",
    softText: "#fef08a",
  }),
  purple: Object.freeze({
    lightest: "#f5d0fe",
    light: "#e9d5ff",
    bright: "#d8b4fe",
    primary: "#a855f7",
    deep: "#7c3aed",
    accent: "#d946ef",
    dark: "#581c87",
    rgb: "168, 85, 247",
    deepRgb: "124, 58, 237",
    softText: "#c4b5fd",
  }),
  cyan: Object.freeze({
    lightest: "#ecfeff",
    light: "#cffafe",
    bright: "#67e8f9",
    primary: "#22d3ee",
    deep: "#0284c7",
    accent: "#38bdf8",
    dark: "#0c4a6e",
    rgb: "34, 211, 238",
    deepRgb: "2, 132, 199",
    softText: "#a5f3fc",
  }),
  emerald: Object.freeze({
    lightest: "#ecfdf5",
    light: "#a7f3d0",
    bright: "#6ee7b7",
    primary: "#34d399",
    deep: "#059669",
    accent: "#10b981",
    dark: "#064e3b",
    rgb: "52, 211, 153",
    deepRgb: "5, 150, 105",
    softText: "#a7f3d0",
  }),
  crimson: Object.freeze({
    lightest: "#fff1f2",
    light: "#fecdd3",
    bright: "#fda4af",
    primary: "#f43f5e",
    deep: "#be123c",
    accent: "#ef4444",
    dark: "#881337",
    rgb: "244, 63, 94",
    deepRgb: "190, 18, 60",
    softText: "#fda4af",
  }),
  blue: Object.freeze({
    lightest: "#eff6ff",
    light: "#bfdbfe",
    bright: "#93c5fd",
    primary: "#3b82f6",
    deep: "#1d4ed8",
    accent: "#60a5fa",
    dark: "#1e3a8a",
    rgb: "59, 130, 246",
    deepRgb: "29, 78, 216",
    softText: "#bfdbfe",
  }),
});

function parseRgbTuple(spec) {
  const raw = resolveSolidFallbackColor(spec, "").trim().toLowerCase();
  if (!raw) return null;
  if (NAMED_RGB[raw]) return NAMED_RGB[raw];
  const hex = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    return [Number.parseInt(h.slice(0, 2), 16), Number.parseInt(h.slice(2, 4), 16), Number.parseInt(h.slice(4, 6), 16)];
  }
  const rgb = raw.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (rgb) return [Math.round(Number(rgb[1])), Math.round(Number(rgb[2])), Math.round(Number(rgb[3]))];
  return null;
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  return [h * 360, s * 100, l * 100];
}

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(100, s)) / 100;
  l = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

function rgbToHex(r, g, b) {
  return "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
}

/**
 * Derives a cohesive 6-shade multi-tone theme palette from any preset name or CSS color,
 * while preserving the exact default palette (`"gold"` or `"purple"`) when omitted.
 */
export function deriveThemePalette(themeColor, defaultPreset = "gold") {
  const fallback = PRESET_THEME_PALETTES[defaultPreset] || PRESET_THEME_PALETTES.gold;
  if (themeColor === undefined || themeColor === null || themeColor === "") return fallback;

  const key = String(typeof themeColor === "string" ? themeColor : "").trim().toLowerCase();
  if (PRESET_THEME_PALETTES[key]) return PRESET_THEME_PALETTES[key];

  const tuple = parseRgbTuple(themeColor);
  if (!tuple) return fallback;

  const [h, s, l] = rgbToHsl(tuple[0], tuple[1], tuple[2]);
  const sat = Math.max(45, Math.min(96, s < 12 ? s : Math.max(s, 68)));
  const baseL = Math.max(40, Math.min(62, l));

  const cLightest = hslToRgb(h, Math.min(100, sat + 5), Math.min(95, baseL + 36));
  const cLight = hslToRgb(h, Math.min(100, sat + 4), Math.min(86, baseL + 22));
  const cBright = hslToRgb(h, sat, Math.min(76, baseL + 12));
  const cPrimary = hslToRgb(h, sat, baseL);
  const cDeep = hslToRgb(h - 6, Math.min(100, sat + 6), Math.max(28, baseL - 14));
  const cAccent = hslToRgb(h + 16, Math.min(100, sat + 8), Math.max(36, baseL - 4));
  const cDark = hslToRgb(h - 8, Math.min(100, sat + 4), Math.max(16, baseL - 30));
  const cSoft = hslToRgb(h, Math.max(35, sat - 12), Math.min(84, baseL + 24));

  return Object.freeze({
    lightest: rgbToHex(...cLightest),
    light: rgbToHex(...cLight),
    bright: rgbToHex(...cBright),
    primary: rgbToHex(...cPrimary),
    deep: rgbToHex(...cDeep),
    accent: rgbToHex(...cAccent),
    dark: rgbToHex(...cDark),
    rgb: `${cPrimary[0]}, ${cPrimary[1]}, ${cPrimary[2]}`,
    deepRgb: `${cDeep[0]}, ${cDeep[1]}, ${cDeep[2]}`,
    softText: rgbToHex(...cSoft),
  });
}
