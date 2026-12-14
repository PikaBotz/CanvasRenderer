import { normalizeQualityKey, SUPPORTED_QUALITIES } from "./quality.js";
import { SUPPORTED_FORMATS } from "./output.js";
import { WATERMARK_POSITIONS } from "./watermark.js";

export const SUPPORTED_EMOJI_FAMILIES = Object.freeze(["apple", "twemoji", "openmoji", "noto", "local", "off"]);

export class CanvasValidationError extends Error {
  constructor(generatorName, errors) {
    super(`Invalid input for "${generatorName}":\n${errors.map((e) => `  • ${e.field}: ${e.message}`).join("\n")}`);
    this.name = "CanvasValidationError";
    this.generator = generatorName;
    this.errors = errors;
  }
}

export function validateCommonOptions(opts = {}, meta = {}) {
  const errors = [];
  if (opts === null || typeof opts !== "object" || Array.isArray(opts)) {
    return [{ field: "options", message: "Options must be a plain object." }];
  }
  if (opts.quality !== undefined && !normalizeQualityKey(opts.quality)) {
    errors.push({ field: "quality", message: `Unsupported quality "${opts.quality}". Allowed: ${SUPPORTED_QUALITIES.join(", ")}.` });
  }
  if (opts.format !== undefined && !SUPPORTED_FORMATS.includes(String(opts.format).trim().toLowerCase())) {
    errors.push({ field: "format", message: `Unsupported format "${opts.format}". Allowed: ${SUPPORTED_FORMATS.join(", ")}.` });
  }
  if (opts.encodeQuality !== undefined) {
    const q = Number(opts.encodeQuality);
    if (!Number.isFinite(q) || q < 1 || q > 100) errors.push({ field: "encodeQuality", message: "Must be a number between 1 and 100." });
  }
  if (opts.output !== undefined && opts.output !== null && (typeof opts.output !== "string" || !opts.output.trim())) {
    errors.push({ field: "output", message: "Must be a non-empty file path string." });
  }
  const versionField = meta.versionOptionKey || "version";
  const selectedTemplateVer =
    opts.templateVersion !== undefined
      ? opts.templateVersion
      : versionField === "version"
        ? opts.version
        : undefined;
  if (selectedTemplateVer !== undefined && Array.isArray(meta.versions) && meta.versions.length > 0) {
    const vNorm = String(selectedTemplateVer).trim().toLowerCase().replace(/^v/, "");
    const allowed = meta.versions.map((v) => String(v).replace(/^v/, ""));
    if (!allowed.includes(vNorm)) {
      const errField = opts.templateVersion !== undefined ? "templateVersion" : versionField;
      errors.push({ field: errField, message: `Unsupported version "${selectedTemplateVer}" for ${meta.name}. Available: ${allowed.map((v) => `v${v}`).join(", ")}.` });
    }
  }
  if (opts.emojiFamily !== undefined && opts.emojiFamily !== null && !SUPPORTED_EMOJI_FAMILIES.includes(String(opts.emojiFamily).trim().toLowerCase())) {
    errors.push({ field: "emojiFamily", message: `Unsupported emojiFamily "${opts.emojiFamily}". Allowed: ${SUPPORTED_EMOJI_FAMILIES.join(", ")}.` });
  }
  if (opts.customFonts !== undefined && opts.customFonts !== null) {
    if (!Array.isArray(opts.customFonts)) errors.push({ field: "customFonts", message: "Must be an array of { family, source } entries." });
    else opts.customFonts.forEach((entry, idx) => {
      if (!entry || typeof entry !== "object" || !entry.family || !entry.source) {
        errors.push({ field: `customFonts[${idx}]`, message: "Each custom font entry requires { family: string, source: path | Buffer }." });
      }
    });
  }
  if (opts.watermark && typeof opts.watermark === "object") {
    if (opts.watermark.position !== undefined && !WATERMARK_POSITIONS.includes(String(opts.watermark.position).trim().toLowerCase())) {
      errors.push({ field: "watermark.position", message: `Invalid position "${opts.watermark.position}". Allowed: ${WATERMARK_POSITIONS.join(", ")}.` });
    }
    if (opts.watermark.opacity !== undefined) {
      const op = Number(opts.watermark.opacity);
      if (!Number.isFinite(op) || op < 0 || op > 1) errors.push({ field: "watermark.opacity", message: "Must be a number between 0 and 1." });
    }
  }
  return errors;
}

export function validateCategoryOptions(category, opts = {}) {
  const errors = [];
  if (category === "chat" && Array.isArray(opts.bubbles) && opts.bubbles.length > 10) {
    errors.push({ field: "bubbles", message: "Maximum 10 bubbles are supported per render." });
  }
  if (category === "cards" && opts.progress !== undefined) {
    const p = Number(opts.progress);
    if (!Number.isFinite(p) || p < 0 || p > 100) errors.push({ field: "progress", message: "Must be a number between 0 and 100." });
  }
  return errors;
}

export function validateGeneratorSchema(schema = {}, opts = {}) {
  const errors = [];
  for (const [field, rule] of Object.entries(schema)) {
    const val = opts[field];
    const isEmpty = val === undefined || val === null || val === "";
    if (rule.required && isEmpty) { errors.push({ field, message: "Field is required." }); continue; }
    if (isEmpty) continue;
    if (rule.type === "string" && typeof val !== "string" && typeof val !== "number") errors.push({ field, message: "Expected a string." });
    else if (rule.type === "number") {
      const n = Number(val);
      if (!Number.isFinite(n)) errors.push({ field, message: "Expected a finite number." });
      else {
        if (rule.min !== undefined && n < rule.min) errors.push({ field, message: `Must be >= ${rule.min}.` });
        if (rule.max !== undefined && n > rule.max) errors.push({ field, message: `Must be <= ${rule.max}.` });
      }
    } else if (rule.type === "boolean" && typeof val !== "boolean") errors.push({ field, message: "Expected a boolean." });
    else if (rule.enum && !rule.enum.includes(String(val).toLowerCase())) errors.push({ field, message: `Invalid value "${val}". Allowed: ${rule.enum.join(", ")}.` });
  }
  return errors;
}

export function runAllValidators(meta, opts) {
  const errors = [
    ...validateCommonOptions(opts, meta),
    ...validateCategoryOptions(meta.category, opts),
    ...validateGeneratorSchema(meta.schema || {}, opts),
    ...(typeof meta.validate === "function" ? meta.validate(opts) || [] : []),
  ];
  if (errors.length > 0) throw new CanvasValidationError(meta.name || "generator", errors);
}
