import dns from "node:dns/promises";
import { getConfig } from "./config.js";

export const OFFLINE_ERROR_MESSAGE = "Internet connection is needed for online mode.";

/**
 * Silently and quickly verifies internet connectivity using DNS lookup with
 * an AbortController timeout guard.
 *
 * @param {object} [options]
 * @param {string} [options.host="google.com"]
 * @param {number} [options.timeoutMs=2500]
 * @param {Function} [options.lookupImpl] - Optional custom lookup implementation (useful for tests).
 * @returns {Promise<boolean>}
 */
export async function checkInternetConnection({
  host,
  timeoutMs,
  lookupImpl,
} = {}) {
  const cfg = getConfig();

  // Allow global override via configure({ onlineCheck }) for deterministic tests or custom environments
  if (!lookupImpl && typeof cfg.onlineCheck === "function") {
    try {
      return Boolean(await cfg.onlineCheck({ host: host || cfg.onlineCheckHost || "google.com", timeoutMs: timeoutMs ?? cfg.onlineCheckTimeoutMs ?? 2500 }));
    } catch {
      return false;
    }
  }

  const targetHost = String(host || cfg.onlineCheckHost || "google.com").trim() || "google.com";
  const ms = Math.max(250, Math.min(15_000, Number(timeoutMs ?? cfg.onlineCheckTimeoutMs ?? 2500)));
  const doLookup = typeof lookupImpl === "function" ? lookupImpl : (h, opts) => dns.lookup(h, opts);

  const controller = new AbortController();
  let timer = null;
  let isOnline = false;

  const abortPromise = new Promise((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(new Error("DNS connectivity check timed out")), { once: true });
    timer = setTimeout(() => controller.abort(), ms);
    if (typeof timer.unref === "function") timer.unref();
  });

  try {
    const lookupPromise = Promise.resolve().then(() => doLookup(targetHost, { signal: controller.signal }));
    // Prevent unhandled rejection if lookup rejects after timeout already won the race
    lookupPromise.catch(() => {});
    await Promise.race([lookupPromise, abortPromise]);
    isOnline = true;
  } catch {
    isOnline = false;
  } finally {
    if (timer) clearTimeout(timer);
  }

  return isOnline;
}

/**
 * Ensures the host has an active internet connection before running an online-mode feature.
 * Throws a clear Error (`code = "ERR_OFFLINE"`) when offline.
 *
 * @param {object} [options]
 * @param {string} [options.host="google.com"]
 * @param {number} [options.timeoutMs=2500]
 * @param {Function} [options.lookupImpl]
 * @param {string} [options.message]
 * @returns {Promise<true>}
 */
export async function assertInternetConnection({
  host,
  timeoutMs,
  lookupImpl,
  message = OFFLINE_ERROR_MESSAGE,
} = {}) {
  const online = await checkInternetConnection({ host, timeoutMs, lookupImpl });
  if (!online) {
    const err = new Error(message || OFFLINE_ERROR_MESSAGE);
    err.code = "ERR_OFFLINE";
    throw err;
  }
  return true;
}
