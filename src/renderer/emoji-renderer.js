/**
 * @module renderer/emoji-renderer
 * Detects emoji graphemes in text and draws them as images onto a
 * `@napi-rs/canvas` context, backed by `EmojiManager`'s provider chain.
 */

import path from 'path'
import { loadImage } from '@napi-rs/canvas'
import emojiDb from 'emoji-db'
import { EmojiManager } from './emoji/emoji-manager.js'
import { getAppleEmojiJsonPath } from './emoji/apple-assets.js'
import {
  twemojiProvider,
  openmojiProvider,
  notoProvider,
  appleProvider,
  appleCdnProvider,
  appleJsonProvider,
  localProvider
} from './emoji/providers.js'
import { getConfig, getLogger } from "../core/config.js";

/**
 * Builds a dash-joined hex codepoint string for a grapheme.
 * @param {string} string - The grapheme cluster to convert.
 * @returns {string} The dash-joined hex codepoint string.
 */
function toCodePoint (string) {
  return [...String(string)].map(ch => ch.codePointAt(0).toString(16)).join('-')
}

/**
 * Detects emoji graphemes and draws their artwork onto a canvas context,
 * delegating provider selection and caching to `EmojiManager`.
 */
export class EmojiRenderer {
  /**
   * @param {object} [options]
   * @param {string} [options.brand='apple'] - Preferred emoji provider name. Also accepted as `emojiProvider`.
   * @param {string[]} [options.emojiFallbackProviders=['twemoji','openmoji','noto']] - Fallback provider order.
   * @param {string} [options.emojiCacheDir] - Cache directory, forwarded to `EmojiManager`.
   * @param {number} [options.emojiCacheMaxAge] - Cache freshness window in ms, forwarded to `EmojiManager`.
   * @param {boolean} [options.emojiOffline] - Offline mode, forwarded to `EmojiManager`.
   * @param {EmojiManager} [options.emojiManager] - Supply a fully configured manager to skip default provider setup entirely.
   * @param {string} [options.appleEmojiDir] - Directory for the directory-mode Apple provider. Defaults to `<cwd>/assets/emoji/apple`.
   * @param {string} [options.appleEmojiFile] - Path to a custom Apple JSON pack. When set, the renderer reads it as-is and never downloads or overwrites it.
   * @param {'json'|'directory'} [options.appleEmojiSource='json'] - Which Apple provider mode to register. 'json' uses the auto-downloaded pack; 'directory' reads individual files from `appleEmojiDir`.
   * @param {object} [options.twemoji] - Options forwarded to `twemojiProvider`.
   * @param {object} [options.openmoji] - Options forwarded to `openmojiProvider`.
   * @param {object} [options.noto] - Options forwarded to `notoProvider`.
   * @param {string} [options.customEmojiDir] - Optional directory registered as an additional `custom` provider.
   */
  constructor (options = {}) {
    this.brand = options.brand || options.emojiProvider || 'apple'
    const origLog = console.log
    console.log = (...args) => getLogger().debug(args.join(" "), { label: "[EMOJI-DB]" })
    try {
      this.db = new emojiDb({ useDefaultDb: true })
    } finally {
      console.log = origLog
    }
    this.imageCache = new Map()
    this.maxImageCache = Number.isFinite(options.maxImageCache) ? options.maxImageCache : 500
    this.loading = new Map()

    const appleSource = options.appleEmojiSource || (options.appleEmojiFile ? 'json' : 'cdn')
    const baseFallbacks = options.emojiFallbackProviders || ['twemoji', 'openmoji', 'noto']
    const effectiveFallbacks =
      this.brand === 'apple' && appleSource !== 'cdn'
        ? ['apple-cdn', ...baseFallbacks]
        : baseFallbacks

    this.manager = options.emojiManager || new EmojiManager({
      provider: this.brand,
      fallbackProviders: effectiveFallbacks,
      cacheDir: options.emojiCacheDir,
      cacheMaxAge: options.emojiCacheMaxAge,
      offline: options.emojiOffline
    })

    if (!options.emojiManager) {
      const appleEmojiDir = options.appleEmojiDir || path.join(getConfig().emojiCacheDir, 'apple')
      const usingDefaultAppleFile = !options.appleEmojiFile
      const appleEmojiFile = options.appleEmojiFile || getAppleEmojiJsonPath()

      const cdnProvider = appleCdnProvider(options.appleCdn)
      if (appleSource === 'directory') {
        this.manager.registerProvider('apple', appleProvider(appleEmojiDir))
        this.manager.registerProvider('apple-cdn', cdnProvider)
      } else if (appleSource === 'json') {
        this.manager.registerProvider('apple', appleJsonProvider(appleEmojiFile, { manageDownload: usingDefaultAppleFile }))
        this.manager.registerProvider('apple-cdn', cdnProvider)
      } else {
        this.manager.registerProvider('apple', cdnProvider)
      }
      this.manager.registerProvider('twemoji', twemojiProvider(options.twemoji))
      this.manager.registerProvider('openmoji', openmojiProvider(options.openmoji))
      this.manager.registerProvider('noto', notoProvider(options.noto))
      if (options.customEmojiDir) this.manager.registerProvider('custom', localProvider(options.customEmojiDir))
    }
  }

  /**
   * Checks whether a string is (or contains) an emoji, first via the
   * `emoji-db` lookup and falling back to a Unicode property regex if that
   * throws on unusual input. Runs on every grapheme during segmentation,
   * so failures here are deliberately not logged to avoid flooding the
   * log on a hot path.
   * @param {string} text - The text or grapheme to check.
   * @returns {boolean} True if the text looks like an emoji.
   */
  isEmoji (text) {
    const str = String(text || '')
    if (!str) return false
    // Fast-path: single plain ASCII characters (letters, digits, punctuation, spaces) are never emoji
    if (str.length === 1 && str.charCodeAt(0) < 0x80) return false
    if (str.length <= 2 && str.charCodeAt(0) < 0x80 && str.charCodeAt(1) < 0x80) return false
    try {
      return Boolean(this.db.searchFromText(str).length) || /(?:[\p{Extended_Pictographic}\p{Emoji_Presentation}]|[\p{Emoji}]\uFE0F?\u20E3)/u.test(str)
    } catch {
      return /(?:[\p{Extended_Pictographic}\p{Emoji_Presentation}]|[\p{Emoji}]\uFE0F?\u20E3)/u.test(str)
    }
  }

  /**
   * Resolves and decodes an emoji grapheme into a drawable image, caching
   * the result (and de-duplicating concurrent lookups of the same
   * grapheme) for the lifetime of this renderer.
   * @param {string} grapheme - The emoji grapheme cluster to load.
   * @returns {Promise<import('@napi-rs/canvas').Image|null>} The decoded image, or null if unavailable.
   */
  async load (grapheme) {
    const key = `${this.brand}:${grapheme}`
    if (this.imageCache.has(key)) return this.imageCache.get(key)
    if (this.loading.has(key)) return this.loading.get(key)

    const promise = (async () => {
      const buffer = await this.manager.resolve(grapheme)
      if (!buffer) return null
      try {
        const image = await loadImage(buffer)
        if (this.maxImageCache > 0 && this.imageCache.size >= this.maxImageCache) {
          const oldest = this.imageCache.keys().next().value
          if (oldest !== undefined) this.imageCache.delete(oldest)
        }
        this.imageCache.set(key, image)
        return image
      } catch (error) {
        getLogger().warn(`⚠️ Could not decode emoji image for ${grapheme}: ${error.message}`)
        return null
      }
    })().finally(() => this.loading.delete(key))

    this.loading.set(key, promise)
    return promise
  }

  /**
   * Draws a grapheme's emoji artwork onto a canvas context if it is one,
   * doing nothing and returning null otherwise.
   * @param {import('@napi-rs/canvas').SKRSContext2D} ctx - The canvas context to draw onto.
   * @param {string} grapheme - The emoji grapheme cluster to draw.
   * @param {number} x - Left edge to draw at.
   * @param {number} baseline - Text baseline y-coordinate the emoji should sit on.
   * @param {number} size - Font size driving the emoji's draw size.
   * @returns {Promise<{width: number, image: import('@napi-rs/canvas').Image}|null>} The drawn width and image, or null if `grapheme` was not an emoji or had no artwork.
   */
  async renderIfEmoji (ctx, grapheme, x, baseline, size) {
    if (!this.isEmoji(grapheme)) return null
    const image = await this.load(grapheme)
    if (!image) return null
    const drawSize = size * 1.15
    ctx.drawImage(image, x, baseline - size + size * 0.12, drawSize, drawSize)
    return { width: drawSize, image }
  }
}

export { toCodePoint }
