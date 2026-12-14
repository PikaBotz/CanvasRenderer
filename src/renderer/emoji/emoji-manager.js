/**
 * @module renderer/emoji/emoji-manager
 * Resolves emoji graphemes to cached image bytes by trying a preferred
 * provider and then a fallback chain, backed by an on-disk cache. See
 * `./providers.js` for the individual provider implementations.
 */

import fs from 'fs'
import path from 'path'
import { getConfig, getLogger } from "../../core/config.js";

const fsp = fs.promises

/**
 * Builds a dash-joined hex codepoint string for a grapheme, stripping the
 * variation selector (`\ufe0f`) so cache filenames stay stable regardless
 * of whether a given source included it.
 * @param {string} string - The grapheme cluster to convert.
 * @param {object} [options]
 * @param {boolean} [options.upper=false] - Return uppercase hex digits instead of lowercase.
 * @returns {string} The dash-joined hex codepoint string.
 */
function toCodePoint (string, { upper = false } = {}) {
  let value = [...String(string)]
    .filter(ch => ch !== '\ufe0f')
    .map(ch => ch.codePointAt(0).toString(16))
    .join('-')

  if (upper) value = value.toUpperCase()
  return value
}

/**
 * Sanitizes a string for safe use as a filename component.
 * @param {string} value - The raw string to sanitize.
 * @returns {string} The string with non-filename-safe characters replaced by underscores.
 */
function safeName (value) {
  return value.replace(/[^a-zA-Z0-9._-]/g, '_')
}

/**
 * Checks whether a buffer's leading bytes match a known image format's
 * magic number (PNG, JPEG, GIF) or look like inline SVG markup.
 * @param {Buffer} buffer - The buffer to inspect.
 * @returns {boolean} True when the buffer looks like image data.
 */
function isImageBuffer (buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) return false
  return buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
    buffer.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) ||
    buffer.subarray(0, 6).toString('ascii') === 'GIF89a' ||
    buffer.subarray(0, 6).toString('ascii') === 'GIF87a' ||
    buffer.subarray(0, 4).toString('ascii') === '<svg'
}

/**
 * Reads a fetch Response into a Buffer, validating that it actually
 * contains image bytes (or declares an SVG content-type) rather than an
 * error page or other unexpected payload.
 * @param {Response} response - The fetch response to read.
 * @returns {Promise<Buffer>} The validated image buffer.
 */
async function readResponseBuffer (response) {
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const contentType = String(response.headers.get('content-type') || '').toLowerCase()
  const buffer = Buffer.from(await response.arrayBuffer())
  if (!isImageBuffer(buffer) && !contentType.includes('image/svg')) {
    throw new Error('Provider returned a non-image response')
  }
  return buffer
}

/**
 * Coordinates emoji artwork resolution: tries a preferred provider then a
 * fallback chain, reuses a fresh on-disk cache entry when available, and
 * falls back to any cached copy (regardless of provider or age) while in
 * offline mode.
 */
export class EmojiManager {
  /**
   * @param {object} [options]
   * @param {string} [options.provider='apple'] - Name of the preferred provider to try first.
   * @param {string[]} [options.fallbackProviders=['twemoji','openmoji','noto']] - Provider names to try, in order, if the preferred one has nothing.
   * @param {string} [options.cacheDir] - Directory for cached artwork. Defaults to `<cwd>/cache`.
   * @param {number} [options.cacheMaxAge] - Milliseconds a cache entry stays "fresh" before a refresh is attempted. Defaults to 30 days.
   * @param {boolean} [options.offline=false] - When true, only ever read from cache; never attempt a network fetch.
   * @param {typeof fetch} [options.fetch] - Fetch implementation to use, defaults to the global `fetch`.
   * @param {number} [options.negativeCacheAge] - Milliseconds a "no artwork found" result is remembered before retrying. Defaults to 10 minutes.
   */
  constructor (options = {}) {
    this.provider = options.provider || options.brand || 'apple'
    this.providers = new Map()
    this.fallbackProviders = options.fallbackProviders || ['twemoji', 'openmoji', 'noto']
    this.cacheDir = options.cacheDir || getConfig().cacheDir
    this.cacheMaxAge = Number.isFinite(options.cacheMaxAge) ? options.cacheMaxAge : 1000 * 60 * 60 * 24 * 30
    this.offline = Boolean(options.offline)
    this.fetch = options.fetch || globalThis.fetch
    this.loading = new Map()
    this.negativeCache = new Map()
    this.maxNegativeCache = Number.isFinite(options.maxNegativeCache) ? options.maxNegativeCache : 500
    this.negativeCacheAge = options.negativeCacheAge || 1000 * 60 * 10
  }

  /**
   * Registers a single emoji provider under a name.
   * @param {string} name - Provider name, matched against `provider`/`fallbackProviders`.
   * @param {import('./providers.js').EmojiProvider} provider - The provider implementation.
   * @returns {EmojiManager} This manager, for chaining.
   */
  registerProvider (name, provider) {
    if (!name || !provider || typeof provider.get !== 'function') throw new TypeError('Invalid emoji provider')
    this.providers.set(String(name), provider)
    return this
  }

  /**
   * Registers several emoji providers at once.
   * @param {Record<string, import('./providers.js').EmojiProvider>} [providers] - Map of provider name to implementation.
   * @returns {EmojiManager} This manager, for chaining.
   */
  registerProviders (providers = {}) {
    for (const [name, provider] of Object.entries(providers)) this.registerProvider(name, provider)
    return this
  }

  /**
   * Builds the cache file path for a provider/grapheme/extension triple.
   * @param {string} providerName - Provider the cached asset came from.
   * @param {string} grapheme - The emoji grapheme cluster.
   * @param {string} [extension='png'] - File extension to use.
   * @returns {string} The cache file path.
   */
  _cachePath (providerName, grapheme, extension = 'png') {
    const key = safeName(toCodePoint(grapheme))
    return path.join(this.cacheDir, `${safeName(providerName)}-${key}.${extension}`)
  }

  /**
   * Reads a cache entry for a provider/grapheme if one exists and is
   * still within `cacheMaxAge`.
   * @param {string} providerName - Provider to check the cache for.
   * @param {string} grapheme - The emoji grapheme cluster.
   * @returns {Promise<Buffer|null>} The cached bytes, or null if absent/stale.
   */
  async _readFreshCache (providerName, grapheme) {
    if (this.cacheMaxAge <= 0) return null
    for (const ext of ['png', 'svg', 'jpg', 'gif']) {
      const file = this._cachePath(providerName, grapheme, ext)
      try {
        const stat = await fsp.stat(file)
        if (Date.now() - stat.mtimeMs <= this.cacheMaxAge) return await fsp.readFile(file)
      } catch {}
    }
    return null
  }

  /**
   * Reads any cached entry for a grapheme across a list of providers,
   * ignoring freshness. Used for offline mode and as a last resort when a
   * fresh download attempt fails.
   * @param {string[]} providerNames - Provider names to check, in order.
   * @param {string} grapheme - The emoji grapheme cluster.
   * @returns {Promise<Buffer|null>} The cached bytes, or null if none exist.
   */
  async _readAnyCache (providerNames, grapheme) {
    for (const providerName of providerNames) {
      for (const ext of ['png', 'svg', 'jpg', 'gif']) {
        const file = this._cachePath(providerName, grapheme, ext)
        try { return await fsp.readFile(file) } catch {}
      }
    }
    return null
  }

  /**
   * Writes a resolved image buffer to the on-disk cache.
   * @param {string} providerName - Provider the bytes came from.
   * @param {string} grapheme - The emoji grapheme cluster.
   * @param {Buffer} buffer - Image bytes to write.
   * @param {string} [extension='png'] - File extension to use.
   * @returns {Promise<string>} The path the bytes were written to.
   */
  async _writeCache (providerName, grapheme, buffer, extension = 'png') {
    await fsp.mkdir(this.cacheDir, { recursive: true })
    const file = this._cachePath(providerName, grapheme, extension)
    await fsp.writeFile(file, buffer)
    return file
  }

  /**
   * Builds the ordered list of provider names to try: the preferred
   * provider first, then each fallback provider, with duplicates removed.
   * @returns {string[]} Provider names in resolution order.
   */
  _providerOrder () {
    return [...new Set([this.provider, ...this.fallbackProviders])]
  }

  /**
   * Fetches fresh artwork for a grapheme from one named provider and
   * writes it to cache on success. Failures are logged and treated as "no
   * artwork from this provider" rather than propagated, so the caller can
   * move on to the next provider in the chain.
   * @param {string} providerName - Provider to fetch from.
   * @param {string} grapheme - The emoji grapheme cluster.
   * @returns {Promise<Buffer|null>} The downloaded bytes, or null on failure.
   */
  async _download (providerName, grapheme) {
    const provider = this.providers.get(providerName)
    if (!provider) return null
    if (typeof provider.get !== 'function') return null

    try {
      const result = await provider.get(grapheme, { codePoint: toCodePoint(grapheme) })
      if (!result) return null

      let buffer
      let extension = provider.extension || 'png'
      if (Buffer.isBuffer(result)) buffer = result
      else if (result instanceof Uint8Array) buffer = Buffer.from(result)
      else if (typeof result === 'string' && result.startsWith('data:')) {
        const comma = result.indexOf(',')
        buffer = Buffer.from(result.slice(comma + 1), result.slice(0, comma).includes(';base64') ? 'base64' : 'utf8')
      } else if (typeof result === 'string') {
        if (!this.fetch) throw new Error('fetch is unavailable in this Node runtime')
        buffer = await readResponseBuffer(await this.fetch(result))
      } else if (result.buffer) {
        buffer = Buffer.isBuffer(result.buffer) ? result.buffer : Buffer.from(result.buffer)
        extension = result.extension || extension
      }

      if (!buffer || !buffer.length) return null
      await this._writeCache(providerName, grapheme, buffer, extension)
      return buffer
    } catch (error) {
      getLogger().warn(`[emoji:${providerName}] ${grapheme}: ${error.message}`)
      return null
    }
  }

  /**
   * Resolves a grapheme to image bytes: a fresh cache hit wins first; then
   * (unless offline) each provider in order is downloaded and cached; a
   * failure across all providers is remembered briefly so repeated lookups
   * of a missing emoji do not keep hammering every provider. In offline
   * mode, any cached copy is returned regardless of age or provider, and
   * no network requests are made at all.
   * @param {string} grapheme - The emoji grapheme cluster to resolve.
   * @returns {Promise<Buffer|null>} Image bytes, or null if no provider has this emoji.
   */
  async resolve (grapheme) {
    const key = String(grapheme)
    if (this.loading.has(key)) return this.loading.get(key)

    const promise = (async () => {
      const providers = this._providerOrder()

      const cached = await this._readAnyCache(providers, key)
      if (this.offline) return cached

      // Respect strict provider priority: check fresh cache -> download per provider
      // before falling back to a lower-priority provider's cache (prevents stale
      // twemoji fallbacks from locking out Apple for 30 days).
      for (const providerName of providers) {
        const fresh = await this._readFreshCache(providerName, key)
        if (fresh) return fresh

        const negKey = `${providerName}:${key}`
        const negative = this.negativeCache.get(negKey)
        if (negative && Date.now() - negative < this.negativeCacheAge) continue

        const buffer = await this._download(providerName, key)
        if (buffer) return buffer

        if (this.maxNegativeCache > 0 && this.negativeCache.size >= this.maxNegativeCache) {
          const oldest = this.negativeCache.keys().next().value
          if (oldest !== undefined) this.negativeCache.delete(oldest)
        }
        this.negativeCache.set(negKey, Date.now())
      }

      return cached || null
    })().finally(() => this.loading.delete(key))

    this.loading.set(key, promise)
    return promise
  }

  /**
   * Deletes the entire on-disk cache directory.
   * @returns {Promise<void>}
   */
  async clearCache () {
    await fsp.rm(this.cacheDir, { recursive: true, force: true })
  }
}

export { toCodePoint }
