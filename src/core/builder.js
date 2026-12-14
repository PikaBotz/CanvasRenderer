import { runAllValidators } from "./validator.js";
import { encodeCanvas } from "./output.js";
import { runCanvasTask } from "./config.js";
import { registerCustomFont } from "../renderer/index.js";

const COMMON_CHAIN_FIELDS = [
  "version", "templateVersion", "quality", "format", "encodeQuality", "matteColor", "output",
  "watermark", "emojiFamily", "emojiFallbackOrder", "localEmojiDir",
  "customFonts", "font", "background", "maxPixels",
];

export function createGenerator(meta) {
  const versionsMap = meta.versionsMap || { "1": meta.render };
  const versionKeys = Object.keys(versionsMap);
  const defaultVersion = String(meta.defaultVersion || versionKeys[versionKeys.length - 1] || "1").replace(/^v/i, "");
  const fullMeta = { ...meta, versions: versionKeys, defaultVersion };

  async function execute(rawOptions = {}) {
    const opts = { ...(meta.defaults || {}), ...(rawOptions || {}) };
    runAllValidators(fullMeta, opts);
    if (Array.isArray(opts.customFonts)) {
      for (const cf of opts.customFonts) await registerCustomFont(cf.source, cf.family);
    }
    const versionField = meta.versionOptionKey || "version";
    const rawTemplateVer = opts.templateVersion !== undefined ? opts.templateVersion : versionField === "version" ? opts.version : undefined;
    const vKey = String(rawTemplateVer ?? defaultVersion).trim().toLowerCase().replace(/^v/, "");
    const renderFn = versionsMap[vKey];
    if (typeof renderFn !== "function") throw new Error(`Generator "${meta.name}" has no renderer for version v${vKey}.`);
    const canvas = await runCanvasTask({ name: `canvas:${meta.name}:v${vKey}`, quality: opts.quality || "4k" }, () => renderFn(opts));
    return encodeCanvas(canvas, { format: opts.format, encodeQuality: opts.encodeQuality, matteColor: opts.matteColor, output: opts.output });
  }

  function createChainBuilder(initial = {}) {
    const state = { ...(initial || {}) };
    const api = {
      options(obj = {}) { Object.assign(state, obj); return api; },
      customFont(family, source) {
        if (!Array.isArray(state.customFonts)) state.customFonts = [];
        state.customFonts.push({ family, source });
        return api;
      },
      format(fmt, extra = {}) {
        state.format = fmt;
        if (extra && typeof extra === "object") {
          if (extra.quality !== undefined) state.encodeQuality = extra.quality;
          if (extra.matteColor !== undefined) state.matteColor = extra.matteColor;
        }
        return api;
      },
      toOptions() { return { ...state }; },
      toBuffer(overrideFormat) { const next = { ...state, output: null }; if (overrideFormat) next.format = overrideFormat; return execute(next); },
      toFile(filePath, overrideFormat) { const next = { ...state, output: filePath }; if (overrideFormat) next.format = overrideFormat; return execute(next); },
      then(onFulfilled, onRejected) { return execute(state).then(onFulfilled, onRejected); },
    };
    const allFields = new Set([...COMMON_CHAIN_FIELDS, ...Object.keys(meta.schema || {}), ...(meta.chainFields || [])]);
    for (const field of allFields) {
      if (field in api) continue;
      api[field] = (value) => { state[field] = value; return api; };
    }
    return new Proxy(api, {
      get(target, prop, receiver) {
        if (prop in target || typeof prop === "symbol" || prop === "catch" || prop === "finally") return Reflect.get(target, prop, receiver);
        return (value) => { state[prop] = value; return receiver; };
      },
    });
  }

  function entry(options) {
    if (options === undefined) return createChainBuilder();
    return execute(options);
  }
  entry.builder = (initial) => createChainBuilder(initial);
  entry.meta = Object.freeze({
    name: meta.name,
    aliases: Object.freeze(meta.aliases || []),
    category: meta.category,
    description: meta.description || "",
    versions: Object.freeze(versionKeys.map((v) => `v${v}`)),
    defaultVersion: `v${defaultVersion}`,
    schema: Object.freeze(meta.schema || {}),
    defaults: Object.freeze(meta.defaults || {}),
  });
  return entry;
}
