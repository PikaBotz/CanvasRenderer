import { getLogger } from "../../core/config.js";
/**
 * @module renderer/emoji/providers
 * Emoji artwork providers. Each provider is a small `{ extension, get() }`
 * object that `EmojiManager` (`./emoji-manager.js`) calls to resolve one
 * grapheme into image bytes, independent of caching/fallback ordering.
 */

import fs from 'fs'
import path from 'path'
import { ensureAppleEmojiJson } from './apple-assets.js'

const fsp = fs.promises

/**
 * @typedef {object} EmojiProviderResult
 * @property {Buffer} buffer - Raw image bytes.
 * @property {string} [extension] - Image format, defaults to the provider's own `extension`.
 */

/**
 * @typedef {object} EmojiProvider
 * @property {string} extension - Default image format this provider returns.
 * @property {function(string, {codePoint: string}): (Promise<EmojiProviderResult|string|Buffer|null>)} get - Resolves one grapheme to artwork.
 */

/**
 * Builds the codepoint string Twemoji expects for a grapheme, keeping the
 * trailing variation selector on ZWJ sequences since Twemoji's asset
 * filenames include it for those specific combinations.
 * @param {string} grapheme - The emoji grapheme cluster.
 * @param {string} codePoint - The grapheme's dash-joined hex codepoints.
 * @returns {string} The codepoint string to use in the Twemoji asset filename.
 */
function twemojiCodePoint (grapheme, codePoint) {
  return [...String(grapheme)].includes('\u200d') && [...String(grapheme)].includes('\ufe0f')
    ? `${codePoint}-fe0f`
    : codePoint
}

/**
 * Creates a Twemoji-backed emoji provider, fetching individual assets from
 * the jsDelivr-hosted Twemoji CDN.
 * @param {object} [options]
 * @param {string} [options.version='17.0.3'] - Twemoji release tag to pin to.
 * @param {'png'|'svg'} [options.format='png'] - Asset format to request.
 * @returns {EmojiProvider} The Twemoji provider.
 */
export function twemojiProvider ({ version = '17.0.3', format = 'png' } = {}) {
  return {
    extension: format,
    /**
     * Resolves one grapheme to a Twemoji CDN URL.
     * @param {string} grapheme - The emoji grapheme cluster to look up.
     * @param {{codePoint: string}} context - Precomputed codepoint info.
     * @returns {string} The asset URL for `EmojiManager` to fetch.
     */
    get (grapheme, { codePoint }) {
      const file = twemojiCodePoint(grapheme, codePoint).toLowerCase()
      if (format === 'svg') return `https://cdn.jsdelivr.net/gh/jdecked/twemoji@${version}/assets/svg/${file}.svg`
      return `https://cdn.jsdelivr.net/gh/jdecked/twemoji@${version}/assets/72x72/${file}.png`
    }
  }
}

/**
 * Creates an OpenMoji-backed emoji provider.
 * @param {object} [options]
 * @param {string} [options.version='latest'] - OpenMoji release tag, or 'latest' for the live site.
 * @param {'png'|'svg'} [options.format='png'] - Asset format to request.
 * @returns {EmojiProvider} The OpenMoji provider.
 */
export function openmojiProvider ({ version = 'latest', format = 'png' } = {}) {
  return {
    extension: format,
    /**
     * Resolves one grapheme to an OpenMoji asset URL.
     * @param {string} grapheme - The emoji grapheme cluster to look up (unused; codePoint is sufficient).
     * @param {{codePoint: string}} context - Precomputed codepoint info.
     * @returns {string} The asset URL for `EmojiManager` to fetch.
     */
    get (grapheme, { codePoint }) {
      const file = codePoint.toUpperCase()
      if (format === 'svg') {
        const base = version === 'latest'
          ? 'https://openmoji.org/data/color/svg'
          : `https://cdn.jsdelivr.net/gh/hfg-gmuend/openmoji@${version}/color/svg`
        return `${base}/${file}.svg`
      }
      const base = version === 'latest'
        ? 'https://openmoji.org/data/color/72x72'
        : `https://cdn.jsdelivr.net/gh/hfg-gmuend/openmoji@${version}/color/72x72`
      return `${base}/${file}.png`
    }
  }
}

/**
 * Creates a Noto Emoji-backed provider. Noto's GitHub assets use uppercase
 * hexadecimal codepoints in their filenames, joined with underscores.
 * @param {object} [options]
 * @param {string} [options.version='latest'] - noto-emoji repo ref to pin to.
 * @returns {EmojiProvider} The Noto provider.
 */
export function notoProvider ({ version = 'latest' } = {}) {
  return {
    extension: 'svg',
    /**
     * Resolves one grapheme to a Noto Emoji asset URL.
     * @param {string} grapheme - The emoji grapheme cluster to look up (unused; codePoint is sufficient).
     * @param {{codePoint: string}} context - Precomputed codepoint info.
     * @returns {string} The asset URL for `EmojiManager` to fetch.
     */
    get (grapheme, { codePoint }) {
      return `https://cdn.jsdelivr.net/gh/googlefonts/noto-emoji@${version}/svg/emoji_u${codePoint.replaceAll('-', '_')}.svg`
    }
  }
}

/**
 * Creates a directory-backed Apple emoji provider, reading one image file
 * per emoji instead of a single JSON pack. This is an alternate to
 * {@link appleJsonProvider} for setups that keep individual Apple assets
 * on disk; select it via `EmojiRenderer`'s `appleEmojiSource: 'directory'`.
 * @param {string} directory - Directory containing one image file per emoji, named `<codepoint>.<ext>`.
 * @returns {EmojiProvider} The directory-backed Apple provider.
 */
export function appleProvider (directory) {
  return localProvider(directory)
}

const PNG_MAGIC = Buffer.from('89504e470d0a1a0a', 'hex')

/**
 * Generates ordered lowercase hex codepoint filename candidates for a grapheme,
 * covering both variation-selector (`-fe0f`) and stripped forms, plus 4-digit
 * zero-padding for short BMP codepoints (e.g. `00a9-fe0f`, `0031-fe0f-20e3`).
 * @param {string} grapheme
 * @returns {string[]}
 */
export function buildAppleCodePointCandidates (grapheme) {
  const rawCps = [...String(grapheme)].map(ch => ch.codePointAt(0).toString(16).toLowerCase())
  const pad4 = (hex) => (hex.length < 4 ? hex.padStart(4, '0') : hex)

  const exact = rawCps.map(pad4).join('-')
  const stripped = rawCps.filter(cp => cp !== 'fe0f').map(pad4).join('-')
  const withFe0f = stripped && !exact.includes('fe0f') ? `${stripped}-fe0f` : null

  return [...new Set([exact, stripped, withFe0f].filter(Boolean))]
}

/**
 * Creates an on-demand Apple emoji provider backed by high-resolution PNGs
 * hosted on jsDelivr (`iamcal/emoji-data` 160x160 primary + `emoji-datasource-apple`
 * 64x64 fallback + GitHub raw backup). Downloads only the emojis actually rendered
 * (~8 KB each) instead of a 30 MB Google Drive blob.
 * @param {object} [options]
 * @param {string} [options.version='16.0.0'] - `emoji-datasource-apple` npm version for 64px fallback.
 * @param {number} [options.timeoutMs=8000] - Per-request timeout in milliseconds.
 * @param {typeof fetch} [options.fetch] - Optional custom fetch implementation.
 * @returns {EmojiProvider}
 */
export function appleCdnProvider ({ version = '16.0.0', timeoutMs = 8000, fetch: customFetch } = {}) {
  const fetchFn = customFetch || globalThis.fetch

  return {
    extension: 'png',
    async get (grapheme) {
      if (typeof fetchFn !== 'function') return null
      const candidates = buildAppleCodePointCandidates(grapheme)
      if (candidates.length === 0) return null

      const urls = []
      // 1) 160x160 crisp Apple PNGs via jsDelivr GitHub CDN (ideal for 2K/4K cards)
      for (const cp of candidates) {
        urls.push(`https://cdn.jsdelivr.net/gh/iamcal/emoji-data@master/img-apple-160/${cp}.png`)
      }
      // 2) 64x64 Apple PNGs via jsDelivr npm CDN (emoji-datasource-apple)
      for (const cp of candidates) {
        urls.push(`https://cdn.jsdelivr.net/npm/emoji-datasource-apple@${version}/img/apple/64/${cp}.png`)
      }
      // 3) Direct GitHub raw 160x160 backup
      for (const cp of candidates) {
        urls.push(`https://raw.githubusercontent.com/iamcal/emoji-data/master/img-apple-160/${cp}.png`)
      }

      for (const url of urls) {
        try {
          const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) })
          if (!res.ok) continue
          const buffer = Buffer.from(await res.arrayBuffer())
          if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_MAGIC)) {
            return { buffer, extension: 'png' }
          }
        } catch {
          // Try next candidate URL
        }
      }
      return null
    }
  }
}

/**
 * Creates the default Apple emoji provider, backed by a single JSON pack
 * mapping hex codepoint strings to base64-encoded PNG/SVG artwork. When
 * `manageDownload` is set, the pack is downloaded from Google Drive on
 * demand via `./apple-assets.js`: a background fetch starts as soon as
 * this provider is created, and any read failure (missing or corrupt
 * file) triggers a fresh download attempt before giving up.
 * @param {string} file - Path to the Apple emoji JSON pack.
 * @param {object} [options]
 * @param {boolean} [options.manageDownload=false] - Whether this provider owns downloading/repairing `file` (only set for the default pack location — never for a caller-supplied custom path).
 * @returns {EmojiProvider} The JSON-backed Apple provider.
 */
export function appleJsonProvider (file, { manageDownload = false } = {}) {
  /** @type {Promise<Record<string, string>|null>|null} */
  let imagesPromise = null

  if (manageDownload) ensureAppleEmojiJson().catch(() => {})

  /**
   * Lazily reads and parses the Apple emoji JSON pack, downloading it
   * first when this provider manages the default asset location. Retries
   * once with a forced re-download if the on-disk file fails to parse.
   * @returns {Promise<Record<string, string>|null>} The parsed codepoint -> base64 map, or null if unavailable.
   */
  async function loadImages () {
    let jsonPath = file
    if (manageDownload) {
      jsonPath = await ensureAppleEmojiJson()
      if (!jsonPath) return null
    }

    try {
      return JSON.parse(await fsp.readFile(jsonPath, 'utf8'))
    } catch (error) {
      if (!manageDownload) throw error
      getLogger().warn(`⚠️ Apple emoji pack looked corrupt, retrying download: ${error.message}`)
      jsonPath = await ensureAppleEmojiJson({ force: true })
      if (!jsonPath) return null
      return JSON.parse(await fsp.readFile(jsonPath, 'utf8'))
    }
  }

  return {
    extension: 'png',
    /**
     * Resolves one grapheme's Apple artwork from the JSON pack.
     * @param {string} grapheme - The emoji grapheme cluster to look up.
     * @returns {Promise<EmojiProviderResult|null>} Image bytes and detected format, or null if not found.
     */
    async get (grapheme) {
      if (!imagesPromise) imagesPromise = loadImages()

      let images
      try {
        images = await imagesPromise
      } catch (error) {
        imagesPromise = null
        throw error
      }
      if (!images) {
        // Never cache a null load permanently so later retries can succeed
        imagesPromise = null
        return null
      }

      const candidates = buildAppleCodePointCandidates(grapheme)
      const rawExact = [...String(grapheme)].map(ch => ch.codePointAt(0).toString(16)).join('-')
      const allKeys = [...new Set([rawExact, ...candidates, ...candidates.map(c => c.toUpperCase())])]
      let encoded = null
      for (const k of allKeys) {
        if (images[k]) {
          encoded = images[k]
          break
        }
      }
      if (!encoded) return null

      const buffer = Buffer.from(encoded, 'base64')
      const header = buffer.subarray(0, 32).toString('utf8').trimStart().toLowerCase()
      if (buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
        return { buffer, extension: 'png' }
      }
      if (header.startsWith('<svg') || header.startsWith('<?xml')) {
        return { buffer, extension: 'svg' }
      }
      return null
    }
  }
}

/**
 * Creates a provider that reads pre-rendered emoji images from a local
 * directory, one file per emoji named `<codepoint>.<ext>`. Used for the
 * directory-mode Apple provider and for `EmojiRenderer`'s optional
 * `customEmojiDir` provider.
 * @param {string} directory - Directory to read image files from.
 * @returns {EmojiProvider} The local directory provider.
 */
export function localProvider (directory) {
  return {
    extension: 'png',
    /**
     * Resolves one grapheme to a local image file, trying each supported
     * extension in turn.
     * @param {string} grapheme - The emoji grapheme cluster to look up (unused; codePoint is sufficient).
     * @param {{codePoint: string}} context - Precomputed codepoint info.
     * @returns {Promise<EmojiProviderResult|null>} Image bytes and format, or null if no matching file exists.
     */
    async get (grapheme, { codePoint }) {
      for (const ext of ['png', 'svg', 'jpg', 'gif']) {
        const file = path.join(directory, `${codePoint}.${ext}`)
        if (fs.existsSync(file)) return { buffer: await fsp.readFile(file), extension: ext }
      }
      return null
    }
  }
}
