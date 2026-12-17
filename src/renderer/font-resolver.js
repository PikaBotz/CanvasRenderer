/**
 * @module renderer/font-resolver
 * Cross-platform font discovery and per-grapheme font matching. Uses
 * `fontkit` to inspect installed TTF/OTF/TTC/OTC files directly instead of
 * depending on a Linux-only tool like `fc-match`.
 */

import fs from 'fs'
import path from 'path'
import os from 'os'
import * as fontkit from 'fontkit'
import { getConfig, getLogger } from "../core/config.js";
import { BUNDLED_FONTS_DIR } from "../core/paths.js";

/**
 * @typedef {object} ResolvedFont
 * @property {string} family - Font family name to use for `ctx.font`.
 * @property {string|null} file - Path to the font file backing this family, or null if it's assumed to be a native/system font.
 * @property {string|null} postscript - The font's PostScript name, if known.
 * @property {boolean} complete - Whether the resolved font actually covers every codepoint in the requested grapheme.
 * @property {number[]} codePoints - The grapheme's Unicode codepoints.
 */

const FONT_EXTENSIONS = new Set(['.ttf', '.otf', '.ttc', '.otc'])

// Invisible formatting / variation-selector codepoints that should not force a cluster to fail coverage checks
const NON_BLOCKING_CODEPOINTS = new Set([0x200B, 0x200C, 0x200D, 0xFE0E, 0xFE0F, 0xFEFF])

/**
 * Builds the list of directories to scan for fonts: OS-standard system
 * font directories, a project-local `assets/fonts` directory (included
 * regardless of platform so bundled fonts always work), and any extra
 * directories from the `UNICODE_RENDERER_FONT_DIRS` environment variable
 * (delimited the same way as `PATH`).
 * @returns {string[]} Deduplicated list of directories to scan.
 */
function defaultFontDirectories () {
  const home = os.homedir()
  const dirs = []

  if (process.platform === 'win32') {
    const windir = process.env.WINDIR || 'C:\\Windows'
    dirs.push(path.join(windir, 'Fonts'))
    if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts'))
  } else if (process.platform === 'darwin') {
    dirs.push('/System/Library/Fonts')
    dirs.push('/Library/Fonts')
    dirs.push(path.join(home, 'Library', 'Fonts'))
  } else {
    dirs.push('/usr/share/fonts')
    dirs.push('/usr/local/share/fonts')
    dirs.push(path.join(home, '.local', 'share', 'fonts'))
    dirs.push(path.join(home, '.fonts'))
  }

  dirs.push(BUNDLED_FONTS_DIR)
  const userFontsDir = getConfig().fontsDir
  if (userFontsDir) dirs.push(userFontsDir)

  if (process.env.UNICODE_RENDERER_FONT_DIRS) {
    dirs.push(...process.env.UNICODE_RENDERER_FONT_DIRS.split(path.delimiter).filter(Boolean))
  }

  return [...new Set(dirs)]
}

/**
 * Recursively walks a list of directories collecting font file paths.
 * @param {string[]} dirs - Directories to walk.
 * @returns {string[]} Deduplicated list of discovered font file paths.
 */
function walkFonts (dirs) {
  const found = []
  const seen = new Set()
  const stack = [...dirs]

  while (stack.length) {
    const dir = stack.pop()
    if (!dir || seen.has(dir)) continue
    seen.add(dir)

    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { continue }

    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (FONT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) found.push(full)
    }
  }

  return [...new Set(found)]
}

/**
 * Derives a font's numeric weight and italic flag from its subfamily name
 * (e.g. "Bold Italic", "SemiBold").
 * @param {import('fontkit').Font} font - The opened font to inspect.
 * @returns {{weight: number, italic: boolean}} Detected weight (100-800) and italic flag.
 */
function styleInfo (font) {
  const sub = String(font.subfamilyName || '').toLowerCase()
  let weight = 400
  if (/thin/.test(sub)) weight = 100
  else if (/extralight|ultralight/.test(sub)) weight = 200
  else if (/light/.test(sub)) weight = 300
  else if (/medium/.test(sub)) weight = 500
  else if (/semibold|demibold/.test(sub)) weight = 600
  else if (/bold/.test(sub)) weight = 700
  else if (/extrabold|ultrabold|black|heavy/.test(sub)) weight = 800
  if (/italic|oblique/.test(sub)) return { weight, italic: true }
  return { weight, italic: false }
}

/**
 * Discovers installed fonts and matches Unicode graphemes to the best
 * available font, scoring candidates by family match, weight/style
 * closeness, and coverage of every codepoint in the grapheme.
 */
export class UnicodeFontResolver {
  /**
   * @param {object} [options]
   * @param {string} [options.primaryFamily='Noto Sans'] - Preferred family to use whenever it covers the requested text.
   * @param {string[]} [options.fontDirs] - Directories to scan for fonts. Defaults to {@link defaultFontDirectories}.
   */
  constructor (options = {}) {
    this.primaryFamily = options.primaryFamily || 'Noto Sans'
    this.fontDirs = options.fontDirs || defaultFontDirectories()
    this.fontFiles = []
    this.fonts = []
    this.byFamily = new Map()
    this.codePointCache = new Map()
    this.graphemeCache = new Map()
    this.maxCacheEntries = Number.isFinite(options.maxCacheEntries) ? options.maxCacheEntries : 8000
    this.initialized = false
  }

  /**
   * Scans `fontDirs` and opens every discovered font with `fontkit`,
   * building the in-memory font list used for matching. Safe to call
   * repeatedly — later calls are no-ops once initialized.
   * @returns {UnicodeFontResolver} This resolver, for chaining.
   */
  refresh () {
    this.initialized = false
    this.fontFiles = []
    this.fonts = []
    this.byFamily.clear()
    this.codePointCache.clear()
    this.graphemeCache.clear()
    return this.initialize()
  }

  initialize () {
    if (this.initialized) return this
    this.fontFiles = walkFonts(this.fontDirs)

    for (const file of this.fontFiles) {
      try {
        const opened = fontkit.openSync(file)
        const faces = opened.type === 'TTC' || Array.isArray(opened.fonts) ? opened.fonts : [opened]

        for (const font of faces) {
          if (!font || !font.familyName || !Array.isArray(font.characterSet)) continue
          const record = {
            file,
            family: font.familyName,
            postscript: font.postscriptName,
            characterSet: new Set(font.characterSet),
            ...styleInfo(font)
          }
          this.fonts.push(record)
          const key = record.family.toLowerCase()
          if (!this.byFamily.has(key)) this.byFamily.set(key, [])
          this.byFamily.get(key).push(record)
        }
      } catch (error) {
        getLogger().warn(`⚠️ Skipping unreadable font ${file}: ${error.message}`)
      }
    }

    this.initialized = true
    return this
  }

  /**
   * Incrementally indexes a newly downloaded font file without re-scanning OS directories.
   * Clears lookup caches so subsequent calls immediately resolve glyphs from the new font.
   * @param {string} file
   * @returns {boolean} True if at least one face was added.
   */
  addFontFile (file) {
    if (!file) return false
    this.initialize()
    if (this.fontFiles.includes(file)) return false
    try {
      const opened = fontkit.openSync(file)
      const faces = opened.type === 'TTC' || Array.isArray(opened.fonts) ? opened.fonts : [opened]
      let added = false
      for (const font of faces) {
        if (!font || !font.familyName || !Array.isArray(font.characterSet)) continue
        const record = {
          file,
          family: font.familyName,
          postscript: font.postscriptName,
          characterSet: new Set(font.characterSet),
          ...styleInfo(font)
        }
        this.fonts.push(record)
        const key = record.family.toLowerCase()
        if (!this.byFamily.has(key)) this.byFamily.set(key, [])
        this.byFamily.get(key).push(record)
        added = true
      }
      if (added) {
        this.fontFiles.push(file)
        this.codePointCache.clear()
        this.graphemeCache.clear()
      }
      return added
    } catch (error) {
      getLogger().warn(`⚠️ Skipping unreadable on-demand font ${file}: ${error.message}`)
      return false
    }
  }

  /**
   * Checks whether a font record contains a glyph for a codepoint.
   * @param {object} record - A font record from `this.fonts`.
   * @param {number} codePoint - The Unicode codepoint to check.
   * @returns {boolean} True if the font has a glyph for this codepoint.
   */
  hasGlyph (record, codePoint) {
    return record.characterSet.has(codePoint)
  }

  /**
   * Scores a font record against requested weight/italic preferences,
   * strongly preferring the configured primary family and deprioritizing
   * symbol/dingbat/icon/emoji-named fonts in favor of conventional text
   * faces (so, for example, a "Wingdings" font doesn't win a match for a
   * plain letter just because it happens to include a similar-looking
   * glyph).
   * @param {object} record - A font record from `this.fonts`.
   * @param {{weight?: number, italic?: boolean}} [requested] - Desired weight/italic.
   * @returns {number} Higher is a better match.
   */
  _setBounded (map, key, value) {
    if (this.maxCacheEntries > 0 && map.size >= this.maxCacheEntries) {
      const oldest = map.keys().next().value
      if (oldest !== undefined) map.delete(oldest)
    }
    map.set(key, value)
  }

  _score (record, requested = {}) {
    const wantedWeight = requested.weight == null ? 400 : Number(requested.weight)
    const wantedItalic = Boolean(requested.italic)
    const effectivePrimary = requested.primaryFamily || this.primaryFamily
    let score = 0

    const norm = (s) => String(s || '').toLowerCase().replace(/[\s_-]+/g, '')
    const recNorm = norm(record.family)
    const primNorm = norm(effectivePrimary)

    if (recNorm === primNorm) {
      score += 100000
    } else if (primNorm && (recNorm.startsWith(primNorm) || primNorm.startsWith(recNorm))) {
      score += 80000
    } else if (/^notosans(?!math|symbols)/.test(recNorm)) {
      score += 20000
    }

    if (record.italic === wantedItalic) score += 5000
    score -= Math.abs(record.weight - wantedWeight)

    const family = record.family.toLowerCase()
    if (/symbol|dingbat|wingdings|webdings|icon|emoji/.test(family)) score -= 10000
    // Keep GNU Unifont strictly as last-resort catch-all so SF-Pro & Noto always take priority
    if (recNorm !== primNorm && /^unifont/.test(recNorm)) {
      score -= 45000
    }
    // Prevent stylized/black display fonts in assets/fonts/ from hijacking regular text
    if (recNorm !== primNorm && /archivo\s*black|game\s*of\s*squids|sonic\s*cut|waltograph|ocr[\s-]*a|\bblack\b|\bheavy\b/.test(family)) {
      score -= 30000
    }
    return score
  }

  /**
   * Finds the best-scoring font that has a glyph for a single codepoint,
   * caching results by codepoint/weight/italic.
   * @param {number} codePoint - The Unicode codepoint to match.
   * @param {{weight?: number, italic?: boolean}} [requested] - Desired weight/italic.
   * @returns {object|null} The best matching font record, or null if none has this glyph.
   */
  _bestForCodePoint (codePoint, requested = {}) {
    const prim = requested.primaryFamily || this.primaryFamily
    const key = `${prim}\u0000${codePoint}:${requested.weight || 400}:${requested.italic ? 1 : 0}`
    if (this.codePointCache.has(key)) return this.codePointCache.get(key)

    this.initialize()
    const candidates = this.fonts.filter(font => this.hasGlyph(font, codePoint))
    candidates.sort((a, b) => this._score(b, requested) - this._score(a, requested))
    const result = candidates[0] || null
    this._setBounded(this.codePointCache, key, result)
    return result
  }

  /**
   * Picks a last-resort font record when nothing covers the requested
   * codepoint(s) at all: the primary family if installed, otherwise the
   * first non-symbol font that can render the replacement character
   * (U+FFFD), otherwise the first font of any kind.
   * @returns {object|null} A fallback font record, or null if no fonts were discovered at all.
   */
  _fallbackRecord () {
    const primary = this.byFamily.get(this.primaryFamily.toLowerCase())
    if (primary?.length) return primary[0]

    return this.fonts.find(font => font.characterSet.has(0xfffd) && !/symbol|dingbat|wingdings|webdings|icon|emoji/i.test(font.family)) ||
      this.fonts.find(font => font.characterSet.has(0xfffd)) ||
      this.fonts.find(font => !/symbol|dingbat|wingdings|webdings|icon|emoji/i.test(font.family)) ||
      this.fonts[0] || null
  }

  /**
   * Resolves a single grapheme cluster to the best available font. First
   * tries to find one font covering every codepoint in the grapheme
   * together — essential for combining marks, variation selectors, and
   * ZWJ sequences to render as a single correct glyph rather than a mix of
   * fonts — then falls back to matching just the first codepoint, and
   * finally to {@link _fallbackRecord}. Results are cached by grapheme,
   * weight, and italic.
   * @param {string} grapheme - The grapheme cluster to resolve.
   * @param {{weight?: number, italic?: boolean}} [requested] - Desired weight/italic.
   * @returns {ResolvedFont} The resolved font, always populated even when no installed font fully covers the grapheme (`complete` will be false in that case).
   */
  resolveGrapheme (grapheme, requested = {}) {
    const prim = requested.primaryFamily || this.primaryFamily
    const key = `${prim}\u0000${grapheme}\u0000${requested.weight || 400}:${requested.italic ? 1 : 0}`
    if (this.graphemeCache.has(key)) return this.graphemeCache.get(key)

    const codePoints = [...grapheme].map(ch => ch.codePointAt(0))
    const requiredCodePoints = codePoints.filter(cp => !NON_BLOCKING_CODEPOINTS.has(cp))
    const checkPoints = requiredCodePoints.length > 0 ? requiredCodePoints : codePoints
    this.initialize()

    // 1) Fast path: single font covers every required codepoint in the grapheme
    const all = this.fonts.filter(font => checkPoints.every(cp => font.characterSet.has(cp)))
    all.sort((a, b) => this._score(b, requested) - this._score(a, requested))

    if (all.length > 0) {
      const winner = all[0]
      const resolved = {
        family: winner.family,
        families: [winner.family],
        file: winner.file,
        fonts: [{ family: winner.family, file: winner.file, postscript: winner.postscript }],
        postscript: winner.postscript,
        complete: true,
        mixed: false,
        codePoints,
        missingCodePoints: []
      }
      this._setBounded(this.graphemeCache, key, resolved)
      return resolved
    }

    // 2) Mixed-font cluster path: resolve each codepoint independently so Skia/HarfBuzz
    //    can shape combining marks over CJK/symbol/box-drawing bases (e.g. `︻̷̿`) via CSS font stack
    const matchedFonts = []
    const seenFamily = new Set()
    const missingCodePoints = []

    for (const cp of checkPoints) {
      const match = this._bestForCodePoint(cp, requested)
      if (match) {
        const famKey = match.family.toLowerCase()
        if (!seenFamily.has(famKey)) {
          seenFamily.add(famKey)
          matchedFonts.push({ family: match.family, file: match.file, postscript: match.postscript })
        }
      } else {
        missingCodePoints.push(cp)
      }
    }

    const primaryMatch = matchedFonts[0] || null
    const fallback = primaryMatch || this._fallbackRecord()
    const families = matchedFonts.length > 0
      ? matchedFonts.map(f => f.family)
      : (fallback ? [fallback.family] : [prim])
    const fonts = matchedFonts.length > 0
      ? matchedFonts
      : (fallback ? [{ family: fallback.family, file: fallback.file, postscript: fallback.postscript }] : [])

    const resolved = fallback ? {
      family: fallback.family,
      families,
      file: fallback.file,
      fonts,
      postscript: fallback.postscript,
      complete: matchedFonts.length > 0 && missingCodePoints.length === 0,
      mixed: matchedFonts.length > 1,
      codePoints,
      missingCodePoints
    } : {
      family: prim,
      families: [prim],
      file: null,
      fonts: [],
      postscript: null,
      complete: false,
      mixed: false,
      codePoints,
      missingCodePoints: checkPoints
    }

    this._setBounded(this.graphemeCache, key, resolved)
    return resolved
  }

  /**
   * Resolves every grapheme in a string, for inspection/debugging.
   * @param {string} text - The text to segment and resolve.
   * @param {{weight?: number, italic?: boolean}} [requested] - Desired weight/italic.
   * @returns {Array<{text: string} & ResolvedFont>} One resolved entry per grapheme, in order.
   */
  inspect (text, requested = {}) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    return [...segmenter.segment(String(text))].map(({ segment }) => ({
      text: segment,
      ...this.resolveGrapheme(segment, requested)
    }))
  }
}

export { defaultFontDirectories }
