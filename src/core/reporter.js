import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getConfig, getLogger } from "./config.js";
import { isSafeRemoteUrl } from "./media.js";
import { checkInternetConnection, logOfflineNoticeOnce } from "./network.js";
import { PACKAGE_ROOT } from "./paths.js";

let cachedPkgMeta = null;
function getPackageMeta() {
  if (cachedPkgMeta) return cachedPkgMeta;
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8"));
    cachedPkgMeta = {
      name: String(raw?.name || "@pikabotz/canvas-renderer"),
      version: String(raw?.version || "1.0.2"),
    };
  } catch {
    cachedPkgMeta = { name: "@pikabotz/canvas-renderer", version: "1.0.2" };
  }
  return cachedPkgMeta;
}

const MAX_REPORTED_KEYS = 2000;
const reportedGlyphKeys = new Set();

/**
 * Resets per-process missing-glyph report deduplication cache (useful for tests).
 */
export function resetReportedGlyphs() {
  reportedGlyphKeys.clear();
}

function formatHexCodePoint(cp) {
  const n = Number(cp);
  if (!Number.isFinite(n) || n < 0) return "U+FFFD";
  return `U+${n.toString(16).toUpperCase().padStart(4, "0")}`;
}

/**
 * Builds a structured, privacy-safe missing-glyph diagnostic payload.
 * Intentionally excludes raw user message text to avoid leaking private chat content.
 *
 * @param {object} params
 * @param {string} params.grapheme
 * @param {number[]} [params.missingCodePoints]
 * @param {number[]} [params.clusterCodePoints]
 * @param {string} [params.primaryFamily]
 * @param {string[]} [params.resolvedFamilies]
 * @returns {object}
 */
export function buildMissingGlyphReport({
  grapheme = "",
  missingCodePoints = [],
  clusterCodePoints = [],
  primaryFamily = "SF-Pro",
  resolvedFamilies = [],
} = {}) {
  const pkg = getPackageMeta();
  const cleanMissing = [...new Set((missingCodePoints || []).filter((cp) => Number.isFinite(Number(cp)) && cp >= 0))];
  const cleanCluster = (clusterCodePoints || []).filter((cp) => Number.isFinite(Number(cp)) && cp >= 0);

  const missingList = cleanMissing.map((cp) => ({
    char: String.fromCodePoint(cp),
    codePoint: formatHexCodePoint(cp),
    decimal: cp,
  }));
  const clusterHex = cleanCluster.map(formatHexCodePoint);
  const missingHexLabel = missingList.map((m) => `${m.codePoint} ('${m.char}')`).join(", ") || "unknown";

  return {
    id: "canvas_renderer",
    type: "package",
    timestamp: Date.now(),
    issue: `Unsupported glyph ${missingHexLabel} in grapheme [${clusterHex.join(", ")}] could not be matched to any installed or fallback font.`,
    glyph: {
      grapheme: String(grapheme || ""),
      missing: missingList,
      clusterCodePoints: clusterHex,
      primaryFamily: String(primaryFamily || "SF-Pro"),
      resolvedFamilies: Array.isArray(resolvedFamilies) ? resolvedFamilies.filter(Boolean) : [],
    },
    technical_data: {
      packageName: pkg.name,
      packageVersion: pkg.version,
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      osType: os.type(),
      osRelease: os.release(),
    },
  };
}

/**
 * Reports an unsupported glyph once per process via `configure({ onMissingGlyph })`
 * and/or an opt-in webhook URL (`configure({ issueReportUrl })`).
 *
 * Never throws; checks internet connectivity first and logs once in the terminal if offline.
 *
 * @param {object} params
 * @param {object} [opts]
 * @param {Function} [opts.fetchImpl=fetch]
 * @param {Function} [opts.lookupImpl]
 * @returns {Promise<{ sent: boolean, deduplicated?: boolean, reason?: string, report?: object }>}
 */
export async function reportMissingGlyph(params = {}, { fetchImpl = fetch, lookupImpl } = {}) {
  const cfg = getConfig();
  const hasCallback = typeof cfg.onMissingGlyph === "function";
  const endpoint = typeof cfg.issueReportUrl === "string" && cfg.issueReportUrl.trim() ? cfg.issueReportUrl.trim() : null;

  if (!hasCallback && !endpoint) {
    return { sent: false, reason: "disabled" };
  }

  const missingCodePoints = Array.isArray(params.missingCodePoints) && params.missingCodePoints.length > 0
    ? params.missingCodePoints
    : (params.clusterCodePoints || []);
  const dedupeKey = [...new Set(missingCodePoints)].sort((a, b) => a - b).join(",");
  if (!dedupeKey) return { sent: false, reason: "empty" };
  if (reportedGlyphKeys.has(dedupeKey)) {
    return { sent: false, deduplicated: true, reason: "deduplicated" };
  }

  if (reportedGlyphKeys.size >= MAX_REPORTED_KEYS) {
    const oldest = reportedGlyphKeys.values().next().value;
    if (oldest !== undefined) reportedGlyphKeys.delete(oldest);
  }
  reportedGlyphKeys.add(dedupeKey);

  const report = buildMissingGlyphReport({
    ...params,
    missingCodePoints,
  });

  if (hasCallback) {
    try {
      await cfg.onMissingGlyph(report);
    } catch (err) {
      getLogger().debug(`onMissingGlyph callback error: ${err?.message || err}`, { label: "[REPORTER]" });
    }
  }

  if (!endpoint) {
    return { sent: hasCallback, reason: "callback_only", report };
  }

  if (!isSafeRemoteUrl(endpoint)) {
    getLogger().warn(`Blocked unsafe issueReportUrl: ${endpoint}`, { label: "[REPORTER]" });
    return { sent: false, reason: "unsafe_url", report };
  }

  const online = await checkInternetConnection({ useCache: true, lookupImpl });
  if (!online) {
    logOfflineNoticeOnce(
      "issue-reporter",
      "No internet connection — skipping automatic unsupported-glyph issue report.",
    );
    return { sent: false, reason: "offline", report };
  }

  try {
    const headers = {
      "Content-Type": "application/json",
      "User-Agent": `PikaBotz-CanvasRenderer/${report.technical_data.packageVersion}`,
      ...(cfg.issueReportHeaders || {}),
    };
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(report),
      signal: AbortSignal.timeout(cfg.issueReportTimeoutMs || 5000),
    });
    if (!res.ok) {
      getLogger().debug(`Issue report endpoint responded HTTP ${res.status}`, { label: "[REPORTER]" });
      return { sent: false, reason: `http_${res.status}`, report };
    }
    return { sent: true, report };
  } catch (err) {
    getLogger().debug(`Issue report request failed: ${err?.message || err}`, { label: "[REPORTER]" });
    return { sent: false, reason: "network_error", report };
  }
}
