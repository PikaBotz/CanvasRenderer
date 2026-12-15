/**
 * Shared Zero-API-Key SFW Anime / Waifu Artwork Engine for @pikabotz/canvas-renderer.
 *
 * Multi-provider automatic failover across active SFW APIs:
 *   - nekos.best v2   (https://nekos.best/api/v2/...)
 *   - waifu.best      (https://api.waifu.best/images?IncludedTags=...&IsNsfw=False&OrderBy=Random&PageSize=1)
 *   - nekosia.cat v1  (https://api.nekosia.cat/api/v1/images/...)
 *   - nekosapi.com v4 (https://api.nekosapi.com/v4/images/random?...)
 *
 * Uses Node's native `fetch`, SSRF URL validation, binary magic-byte checks,
 * and `@napi-rs/canvas` (zero `sharp` dependency).
 */

import { createCanvas, loadImage } from "@napi-rs/canvas";
import { getConfig } from "./config.js";
import { isSafeRemoteUrl } from "./media.js";
import { assertInternetConnection } from "./network.js";

const META_TIMEOUT_MS = 6_000;
const IMAGE_TIMEOUT_MS = 10_000;
const USER_AGENT = "PikaBotz-CanvasRenderer/1.0.2 (+https://github.com/PikaBotz/CanvasRenderer)";

const WAIFU_BEST_BASES = [
  "https://api.waifu.best",
  "https://waifu-api-eosin.vercel.app",
];

export const WAIFU_SFW_CATEGORIES = Object.freeze([
  {
    key: "waifu",
    label: "Waifu",
    aliases: ["auto", "anime", "girl"],
    providers: [
      { id: "nekos.best", tag: "waifu" },
      { id: "waifu.best", tag: "waifu" },
      { id: "nekosia.cat", tag: "cute" },
      { id: "nekosapi", tag: "girl" },
    ],
  },
  {
    key: "neko",
    label: "Neko",
    aliases: ["catgirl"],
    providers: [
      { id: "nekos.best", tag: "neko" },
      { id: "nekosia.cat", tag: "catgirl" },
      { id: "nekosapi", tag: "catgirl" },
    ],
  },
  {
    key: "kitsune",
    label: "Kitsune",
    aliases: ["foxgirl"],
    providers: [
      { id: "nekos.best", tag: "kitsune" },
      { id: "nekosia.cat", tag: "foxgirl" },
      { id: "nekosapi", tag: "foxgirl" },
    ],
  },
  {
    key: "husbando",
    label: "Husbando",
    aliases: [],
    providers: [
      { id: "nekos.best", tag: "husbando" },
      { id: "nekosapi", tag: "boy" },
    ],
  },
  {
    key: "maid",
    label: "Maid",
    aliases: [],
    providers: [
      { id: "waifu.best", tag: "maid" },
      { id: "nekosia.cat", tag: "maid" },
      { id: "nekosapi", tag: "maid" },
    ],
  },
  {
    key: "uniwaifu",
    label: "Uniform Waifu",
    aliases: ["uniform"],
    providers: [
      { id: "waifu.best", tag: "uniform" },
      { id: "nekosia.cat", tag: "uniform" },
      { id: "nekosapi", tag: "school_uniform" },
    ],
  },
  {
    key: "shinobu",
    label: "Shinobu",
    aliases: [],
    providers: [
      { id: "waifu.best", tag: "waifu" },
      { id: "nekos.best", tag: "waifu" },
      { id: "nekosia.cat", tag: "cute" },
    ],
  },
  {
    key: "megumin",
    label: "Megumin",
    aliases: [],
    providers: [
      { id: "waifu.best", tag: "waifu" },
      { id: "nekos.best", tag: "waifu" },
      { id: "nekosia.cat", tag: "cute" },
    ],
  },
]);

const CATEGORY_MAP = new Map();
for (const cat of WAIFU_SFW_CATEGORIES) {
  CATEGORY_MAP.set(cat.key.toLowerCase(), cat);
  for (const alias of cat.aliases) {
    CATEGORY_MAP.set(alias.toLowerCase(), cat);
  }
}

export function resolveWaifuCategory(input) {
  const key = String(input || "").trim().toLowerCase();
  if (!key) return null;
  return CATEGORY_MAP.get(key) || null;
}

export function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg", isGif: false };
  }
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { mime: "image/png", ext: "png", isGif: false };
  }
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mime: "image/webp", ext: "webp", isGif: false };
  }
  if (buffer.subarray(0, 4).toString("ascii") === "GIF8") {
    return { mime: "image/gif", ext: "gif", isGif: true };
  }
  return null;
}

async function rasterizeStaticFrameToPng(buffer) {
  const img = await loadImage(buffer);
  const w = Math.max(1, img.width || 1);
  const h = Math.max(1, img.height || 1);
  const c = createCanvas(w, h);
  c.getContext("2d").drawImage(img, 0, 0, w, h);
  return c.encode("png");
}

async function queryProvider(provider, { fetchImpl = fetch, timeoutMs = META_TIMEOUT_MS } = {}) {
  const tag = encodeURIComponent(provider.tag);
  const headers = { Accept: "application/json", "User-Agent": USER_AGENT };

  if (provider.id === "nekos.best") {
    const res = await fetchImpl(`https://nekos.best/api/v2/${tag}`, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const item = Array.isArray(data?.results) ? data.results[0] : null;
    if (!isSafeRemoteUrl(item?.url)) throw new Error("empty url");
    return {
      url: item.url.trim(),
      artist: item.artist_name || null,
      sourceUrl: isSafeRemoteUrl(item.source_url)
        ? item.source_url.trim()
        : (isSafeRemoteUrl(item.artist_href) ? item.artist_href.trim() : null),
      provider: "nekos.best",
    };
  }

  if (provider.id === "waifu.best") {
    let lastErr = "no response";
    for (const base of WAIFU_BEST_BASES) {
      try {
        const res = await fetchImpl(
          `${base}/images?IncludedTags=${tag}&IsNsfw=False&OrderBy=Random&PageSize=1`,
          { headers, signal: AbortSignal.timeout(timeoutMs) },
        );
        if (!res.ok) {
          lastErr = `HTTP ${res.status}`;
          continue;
        }
        const data = await res.json();
        const item =
          (Array.isArray(data?.items) ? data.items[0] : null) ||
          (Array.isArray(data?.images) ? data.images[0] : null);
        if (!isSafeRemoteUrl(item?.url)) {
          lastErr = "empty item";
          continue;
        }
        const artistName =
          item?.artist?.name ||
          (Array.isArray(item?.artists) ? item.artists[0]?.name : null) ||
          null;
        return {
          url: item.url.trim(),
          artist: artistName,
          sourceUrl: isSafeRemoteUrl(item?.source) ? item.source.trim() : null,
          provider: "waifu.best",
        };
      } catch (err) {
        lastErr = err?.message || String(err);
      }
    }
    throw new Error(lastErr);
  }

  if (provider.id === "nekosia.cat") {
    const res = await fetchImpl(
      `https://api.nekosia.cat/api/v1/images/${tag}?count=1`,
      { headers, signal: AbortSignal.timeout(timeoutMs) },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const url = data?.image?.compressed?.url || data?.image?.original?.url;
    if (!isSafeRemoteUrl(url)) throw new Error("empty url");
    const artist = data?.attribution?.artist?.username || null;
    const sourceUrl = data?.attribution?.source?.url || null;
    return {
      url: url.trim(),
      artist,
      sourceUrl: isSafeRemoteUrl(sourceUrl) ? sourceUrl.trim() : null,
      provider: "nekosia.cat",
    };
  }

  if (provider.id === "nekosapi") {
    const res = await fetchImpl(
      `https://api.nekosapi.com/v4/images/random?limit=1&tags=${tag}`,
      { headers, signal: AbortSignal.timeout(timeoutMs) },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
    const item = list[0];
    if (!isSafeRemoteUrl(item?.url)) throw new Error("empty url");
    return {
      url: item.url.trim(),
      artist: item.artist_name || null,
      sourceUrl: isSafeRemoteUrl(item.source_url) ? item.source_url.trim() : null,
      provider: "nekosapi",
    };
  }

  throw new Error(`Unsupported provider: ${provider.id}`);
}

export async function downloadWaifuImage(
  url,
  { fetchImpl = fetch, timeoutMs = IMAGE_TIMEOUT_MS, staticOnly = false } = {},
) {
  if (!isSafeRemoteUrl(url)) throw new Error("Unsafe remote image URL");
  const maxBytes = getConfig().maxRemoteImageBytes || 16 * 1024 * 1024;

  const res = await fetchImpl(url, {
    headers: { Accept: "image/*,*/*;q=0.8", "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Image HTTP ${res.status}`);

  const contentLength = Number(res.headers?.get?.("content-length") || 0);
  if (contentLength > maxBytes) {
    throw new Error(`Image exceeds max allowed size (${maxBytes} bytes)`);
  }

  let buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length === 0) throw new Error("Empty image response");
  if (buffer.length > maxBytes) throw new Error(`Image exceeds max allowed size (${maxBytes} bytes)`);

  const detected = detectImageType(buffer);
  if (!detected) throw new Error("Response is not a valid image binary");

  let { mime, ext, isGif } = detected;
  if (staticOnly && isGif) {
    buffer = await rasterizeStaticFrameToPng(buffer);
    mime = "image/png";
    ext = "png";
    isGif = false;
  }

  return { buffer, mime, ext, isGif };
}

function orderProviders(providers, { shufflePrimary = true } = {}) {
  if (!shufflePrimary || providers.length <= 1) return [...providers];
  const copy = [...providers];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Fetches an SFW anime / waifu image buffer with multi-provider automatic failover.
 * Checks internet connectivity first by default (`checkOnline: true`).
 *
 * @param {string|Object} [categoryOrKey="waifu"]
 * @param {object} [options]
 * @param {boolean} [options.checkOnline=true]
 * @param {boolean} [options.shufflePrimary=true]
 * @param {boolean} [options.staticOnly=false]
 * @param {Function} [options.fetchImpl=fetch]
 * @param {Function} [options.lookupImpl]
 * @returns {Promise<{ category: Object, url: string, artist: string|null, sourceUrl: string|null, provider: string, buffer: Buffer, mime: string, ext: string, isGif: boolean }>}
 */
export async function fetchWaifuImage(
  categoryOrKey = "waifu",
  {
    checkOnline = true,
    shufflePrimary = true,
    staticOnly = false,
    fetchImpl = fetch,
    lookupImpl,
  } = {},
) {
  if (checkOnline) {
    await assertInternetConnection({ lookupImpl });
  }

  const category =
    typeof categoryOrKey === "string"
      ? resolveWaifuCategory(categoryOrKey)
      : categoryOrKey;

  if (!category || !Array.isArray(category.providers)) {
    throw new Error(`Unknown Waifu SFW category '${categoryOrKey}'.`);
  }

  const chain = orderProviders(category.providers, { shufflePrimary });
  const errors = [];

  for (const prov of chain) {
    try {
      const meta = await queryProvider(prov, { fetchImpl });
      const media = await downloadWaifuImage(meta.url, { fetchImpl, staticOnly });
      return {
        category,
        ...meta,
        ...media,
      };
    } catch (err) {
      errors.push(`${prov.id}: ${err?.message || err}`);
    }
  }

  throw new Error(`All SFW anime image providers failed (${errors.join(" | ")})`);
}
