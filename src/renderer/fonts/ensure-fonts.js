/**
 * @module renderer/fonts/ensure-fonts
 * Manages on-demand font downloads into `assets/fonts/` for all platforms (WA & TG):
 *  - `ensureAppleFont()` downloads Apple's `SF-Pro.ttf` on first use (single-flight,
 *    Google Drive HTML/UUID/cookie bypass, TTF/OTF magic-byte validation, same-dir
 *    atomic write) and registers it as `"SF-Pro"` and `"SF Pro"`.
 *  - `ensureRendererFonts()` downloads clean Noto Sans + Math/Symbols fallback fonts
 *    so fancy Unicode names & regular text render consistently across Linux/containers.
 */

import fs from 'fs'
import path from 'path'
import { GlobalFonts } from '@napi-rs/canvas'
import { getConfig, getLogger } from "../../core/config.js";
import { checkInternetConnection, logOfflineNoticeOnce } from "../../core/network.js";
import { BUNDLED_FONTS_DIR } from "../../core/paths.js";

const fsp = fs.promises

const getFontsDir = () => getConfig().fontsDir
export const getSfProFontPath = () => path.join(getFontsDir(), 'SF-Pro.ttf')
export const SF_PRO_FONT_PATH = getSfProFontPath()

const APPLE_SF_PRO_DRIVE_ID = '1bVYuOuDGdurF9aIhatu7G5hUOKle6VBG'
const FAILURE_COOLDOWN_MS = 5 * 60 * 1000
const DOWNLOAD_TIMEOUT_MS = 60_000
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

const REQUIRED_FONTS = {
  'NotoSans-Regular.ttf': 'https://cdn.jsdelivr.net/gh/notofonts/notofonts.github.io/fonts/NotoSans/hinted/ttf/NotoSans-Regular.ttf',
  'NotoSansMath-Regular.ttf': 'https://cdn.jsdelivr.net/gh/notofonts/notofonts.github.io/fonts/NotoSansMath/hinted/ttf/NotoSansMath-Regular.ttf',
  'NotoSansSymbols-Regular.ttf': 'https://cdn.jsdelivr.net/gh/notofonts/notofonts.github.io/fonts/NotoSansSymbols/hinted/ttf/NotoSansSymbols-Regular.ttf',
  'NotoSansSymbols2-Regular.ttf': 'https://cdn.jsdelivr.net/gh/notofonts/notofonts.github.io/fonts/NotoSansSymbols2/hinted/ttf/NotoSansSymbols2-Regular.ttf'
}

let inFlight = null
let sfProInFlight = null
let sfProCooldownUntil = 0
let sfProRegistered = false

export function isValidFontBuffer (buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4096) return false
  const tag = buf.subarray(0, 4)
  const hex = tag.toString('hex')
  const ascii = tag.toString('ascii')
  // TrueType (00010000), Apple TrueType ('true'), OpenType CFF ('OTTO'), TTC ('ttcf')
  return hex === '00010000' || ascii === 'OTTO' || ascii === 'true' || ascii === 'ttcf'
}

async function isValidFontFile (filePath) {
  let handle
  try {
    handle = await fsp.open(filePath, 'r')
    const { size } = await handle.stat()
    if (size < 4096) return false
    const head = Buffer.alloc(4)
    await handle.read(head, 0, 4, 0)
    return isValidFontBuffer(Buffer.concat([head, Buffer.alloc(4096)]))
  } catch {
    return false
  } finally {
    await handle?.close()
  }
}

/**
 * Extracts Set-Cookie `name=value` pairs from a Fetch Response into a cookie Map.
 */
function mergeCookies (cookieMap, response) {
  const rawList =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : response.headers.get('set-cookie')
        ? [response.headers.get('set-cookie')]
        : []

  for (const raw of rawList) {
    const first = String(raw || '').split(';')[0].trim()
    const eq = first.indexOf('=')
    if (eq > 0) {
      cookieMap.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim())
    }
  }
}

function formatCookieHeader (cookieMap) {
  return [...cookieMap.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
}

/**
 * Fetches a URL while manually following redirects so cookies and browser
 * headers are preserved across `drive.google.com` -> `drive.usercontent.google.com`.
 */
async function fetchWithCookies (startUrl, cookieMap, { maxRedirects = 8, fetchImpl = globalThis.fetch } = {}) {
  let url = startUrl
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const headers = { 'User-Agent': BROWSER_UA }
    const cookieStr = formatCookieHeader(cookieMap)
    if (cookieStr) headers.Cookie = cookieStr

    const res = await fetchImpl(url, {
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
    })
    mergeCookies(cookieMap, res)

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location')
      if (!loc) return res
      url = new URL(loc, url).toString()
      continue
    }
    return res
  }
  throw new Error('Too many redirects from Google Drive')
}

/**
 * Parses Google Drive's HTML virus-scan confirmation page (`<form id="download-form">`,
 * hidden `<input name="uuid" ...>` / `confirm` / `at` fields, or fallback confirm links)
 * to build the confirmed direct download URL.
 *
 * @param {string} html
 * @param {string} fileId
 * @returns {{ url: string|null, diagnostic: string }}
 */
export function parseGoogleDriveConfirmHtml (html, fileId) {
  const text = String(html || '')

  // 1) Parse <form id="download-form" action="..."> and all hidden <input> fields
  const formMatch = text.match(/<form[^>]*id=["']download-form["'][^>]*action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/i) ||
    text.match(/<form[^>]*action=["']([^"']*download[^"']*)["'][^>]*>([\s\S]*?)<\/form>/i)

  if (formMatch) {
    const action = formMatch[1].replaceAll('&amp;', '&')
    const inner = formMatch[2]
    const params = new URLSearchParams()

    const inputRe = /<input[^>]+>/gi
    let m
    while ((m = inputRe.exec(inner)) !== null) {
      const tag = m[0]
      const nameM = tag.match(/\bname=["']([^"']+)["']/i)
      const valM = tag.match(/\bvalue=["']([^"']*)["']/i)
      if (nameM) params.set(nameM[1], valM ? valM[1] : '')
    }
    if (!params.has('id')) params.set('id', fileId)
    if (!params.has('export')) params.set('export', 'download')
    if (!params.has('confirm')) params.set('confirm', 't')

    const target = new URL(action, 'https://drive.usercontent.google.com')
    for (const [k, v] of params.entries()) target.searchParams.set(k, v)
    return { url: target.toString(), diagnostic: 'Parsed download-form' }
  }

  // 2) Direct UUID regex fallback (exact pattern used in index.js)
  const uuidMatch = text.match(/name=["']uuid["']\s+value=["']([^"']+)["']/i) ||
    text.match(/value=["']([^"']+)["']\s+name=["']uuid["']/i)
  if (uuidMatch) {
    const confirmMatch = text.match(/name=["']confirm["']\s+value=["']([^"']+)["']/i)
    const confirm = confirmMatch ? confirmMatch[1] : 't'
    return {
      url: `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=${encodeURIComponent(confirm)}&uuid=${encodeURIComponent(uuidMatch[1])}`,
      diagnostic: 'Parsed uuid input'
    }
  }

  // 3) Legacy confirm token in href/URL
  const legacyConfirm = text.match(/confirm=([0-9A-Za-z_-]+)/)
  if (legacyConfirm) {
    return {
      url: `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=${encodeURIComponent(legacyConfirm[1])}`,
      diagnostic: 'Parsed legacy confirm token'
    }
  }

  // 4) Diagnose why Drive refused to serve the file
  if (/too many users have viewed or downloaded|quota exceeded/i.test(text)) {
    return { url: null, diagnostic: 'Google Drive download quota exceeded (too many recent downloads)' }
  }
  if (/accounts\.google\.com|ServiceLogin|Sign in - Google Accounts|You need access/i.test(text)) {
    return { url: null, diagnostic: 'Google Drive file is private/restricted (set sharing to "Anyone with the link")' }
  }
  if (/sorry, the file you have requested does not exist|error 404/i.test(text)) {
    return { url: null, diagnostic: 'Google Drive file does not exist or was deleted (404)' }
  }
  const titleMatch = text.match(/<title>([^<]{1,120})<\/title>/i)
  const titleInfo = titleMatch ? ` ("${titleMatch[1].trim()}")` : ''
  return { url: null, diagnostic: `Google Drive returned an unexpected HTML page without a download token${titleInfo}` }
}

/**
 * Downloads a binary font from Google Drive using the full HTML/UUID/cookie
 * bypass (mirroring `index.js`), validating TTF/OTF/TTC magic bytes.
 */
export async function fetchGoogleDriveFont (fileId, { fetchImpl = globalThis.fetch } = {}) {
  const cookies = new Map()
  const initialUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`

  let res = await fetchWithCookies(initialUrl, cookies, { fetchImpl })
  if (!res.ok) throw new Error(`Google Drive responded with HTTP ${res.status}`)

  let buf = Buffer.from(await res.arrayBuffer())
  if (isValidFontBuffer(buf)) return buf

  const contentType = String(res.headers.get('content-type') || '').toLowerCase()
  const looksHtml =
    contentType.includes('text/html') ||
    buf.subarray(0, 64).toString('utf8').trimStart().startsWith('<')

  if (looksHtml) {
    const html = buf.toString('utf8')
    const parsed = parseGoogleDriveConfirmHtml(html, fileId)
    if (!parsed.url) throw new Error(parsed.diagnostic)

    res = await fetchWithCookies(parsed.url, cookies, { fetchImpl })
    if (!res.ok) throw new Error(`Google Drive confirmed download returned HTTP ${res.status}`)

    buf = Buffer.from(await res.arrayBuffer())
    if (isValidFontBuffer(buf)) return buf

    const retryHtml = buf.toString('utf8')
    const retryDiag = parseGoogleDriveConfirmHtml(retryHtml, fileId)
    throw new Error(retryDiag.diagnostic || 'Confirmed Google Drive response is not a valid TTF/OTF font')
  }

  throw new Error(`Downloaded file (${buf.length} bytes) is not a valid TTF/OTF/TTC font`)
}

function registerSfPro () {
  if (sfProRegistered) return
  try {
    GlobalFonts.registerFromPath(getSfProFontPath(), 'SF-Pro')
    GlobalFonts.registerFromPath(getSfProFontPath(), 'SF Pro')
    sfProRegistered = true
  } catch {}
}

async function atomicWriteFile (destPath, buffer) {
  const dir = path.dirname(destPath)
  await fsp.mkdir(dir, { recursive: true })
  // Keep temp file in the SAME directory as destPath so rename() never hits EXDEV
  const tmpPath = path.join(dir, `.${path.basename(destPath)}.${process.pid}.${Date.now()}.tmp`)
  try {
    await fsp.writeFile(tmpPath, buffer)
    await fsp.rename(tmpPath, destPath)
  } catch (err) {
    await fsp.rm(tmpPath, { force: true }).catch(() => {})
    throw err
  }
}

/**
 * Ensures Apple's `SF-Pro.ttf` is present on disk and registered as `"SF-Pro"` / `"SF Pro"`.
 * Safe to call on-demand from any WA or TG canvas generator: zero startup overhead,
 * single-flight deduplication, Google Drive HTML/UUID/cookie bypass, atomic same-dir write,
 * and instant no-op once cached.
 *
 * Optional env override: set `APPLE_FONT_URL` to a direct raw TTF/OTF URL to bypass Drive.
 *
 * @param {object} [options]
 * @param {boolean} [options.force=false] - Force re-download even if present or in cooldown.
 * @returns {Promise<string|null>} Local path to `SF-Pro.ttf`, or `null` if unavailable.
 */
export function ensureAppleFont ({ force = false } = {}) {
  if (sfProInFlight) return sfProInFlight
  if (!force && Date.now() < sfProCooldownUntil) return Promise.resolve(null)

  sfProInFlight = (async () => {
    try {
      if (!force && await isValidFontFile(getSfProFontPath())) {
        registerSfPro()
        return getSfProFontPath()
      }

      if (!await checkInternetConnection({ useCache: true })) {
        logOfflineNoticeOnce('fonts', 'No internet connection — skipping on-demand font download (using locally installed fonts).')
        return null
      }

      getLogger().info('📦 Downloading Apple SF-Pro font on demand...', { label: '[FONTS]' })

      let buffer = null
      const customUrl = String(process.env.APPLE_FONT_URL || '').trim()
      if (customUrl) {
        const res = await fetch(customUrl, {
          headers: { 'User-Agent': BROWSER_UA },
          signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
        })
        if (!res.ok) throw new Error(`APPLE_FONT_URL responded with HTTP ${res.status}`)
        const candidate = Buffer.from(await res.arrayBuffer())
        if (!isValidFontBuffer(candidate)) throw new Error('APPLE_FONT_URL did not return a valid TTF/OTF font')
        buffer = candidate
      } else {
        buffer = await fetchGoogleDriveFont(APPLE_SF_PRO_DRIVE_ID)
      }

      await atomicWriteFile(getSfProFontPath(), buffer)

      sfProCooldownUntil = 0
      sfProRegistered = false
      registerSfPro()
      getLogger().success('✅ Apple SF-Pro font ready.', { label: '[FONTS]' })
      return getSfProFontPath()
    } catch (error) {
      sfProCooldownUntil = Date.now() + FAILURE_COOLDOWN_MS
      getLogger().warn(`⚠️ Could not download Apple SF-Pro font (using fallback): ${error.message}`, { label: '[FONTS]' })
      return null
    }
  })().finally(() => { sfProInFlight = null })

  return sfProInFlight
}

/**
 * Downloads any missing Noto fallback fonts into `assets/fonts/`.
 * Concurrent calls share one single-flight attempt.
 * @returns {Promise<void>}
 */
export function ensureRendererFonts () {
  if (!inFlight) inFlight = downloadMissingFonts().finally(() => { inFlight = null })
  return inFlight
}

async function downloadMissingFonts () {
  await fsp.mkdir(getFontsDir(), { recursive: true })

  let checkedOnline = false
  for (const [filename, url] of Object.entries(REQUIRED_FONTS)) {
    const dest = path.join(getFontsDir(), filename)
    if (await isValidFontFile(dest)) continue

    if (!checkedOnline) {
      checkedOnline = true
      if (!await checkInternetConnection({ useCache: true })) {
        logOfflineNoticeOnce('fonts', 'No internet connection — skipping on-demand Noto font downloads (using locally installed fonts).')
        return
      }
    }

    try {
      getLogger().info(`📦 Downloading font ${filename}...`, { label: '[FONTS]' })
      const response = await fetch(url, {
        headers: { 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(25_000)
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const buffer = Buffer.from(await response.arrayBuffer())
      if (!isValidFontBuffer(buffer)) throw new Error('Downloaded file is not a valid TTF/OTF font')
      await atomicWriteFile(dest, buffer)
      getLogger().success(`✅ Font ${filename} ready.`, { label: '[FONTS]' })
    } catch (error) {
      getLogger().error(`❌ Failed to download font ${filename}: ${error.message}`, { label: '[FONTS]' })
    }
  }
}

export const BREAK_BRUSH_FONT_PATH = path.join(BUNDLED_FONTS_DIR, 'Break Brush.ttf')

const RANKUP_FONTS = {
  'Poppins-SemiBoldItalic.ttf': {
    family: 'RankUpItalic',
    url: 'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/poppins/Poppins-SemiBoldItalic.ttf'
  },
  'Poppins-Bold.ttf': {
    family: 'RankUpBold',
    url: 'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/poppins/Poppins-Bold.ttf'
  }
}

const RANKUP_BRUSH_FALLBACK_FONT = {
  filename: 'PermanentMarker-Regular.ttf',
  family: 'RankUpBrushFallback',
  url: 'https://cdn.jsdelivr.net/gh/google/fonts@main/apache/permanentmarker/PermanentMarker-Regular.ttf'
}

export const RANKUP_FONT_FAMILIES = Object.freeze({
  brush: 'RankUpBrush',
  brushNative: 'Break Brush',
  brushFallback: 'RankUpBrushFallback',
  italic: 'RankUpItalic',
  bold: 'RankUpBold'
})

let rankUpFontsInFlight = null
const registeredRankUpFiles = new Set()

function registerRankUpFontFile (filePath, family) {
  const key = `${family}:${filePath}`
  if (registeredRankUpFiles.has(key)) return true
  try {
    const ok = GlobalFonts.registerFromPath(filePath, family)
    if (ok !== false) {
      registeredRankUpFiles.add(key)
      return true
    }
  } catch {}
  return false
}

/**
 * Synchronously registers bundled local fonts (`Break Brush.ttf`, `ArchivoBlack-Regular.ttf`,
 * and any cached Poppins files already on disk) at module load time — before the first
 * canvas is ever created — so the very first Level-Up / Rank-Up notification renders the
 * stylish brush font immediately with zero fallback glitch.
 */
export function registerBundledRankUpFonts () {
  const status = { brush: false, brushFallback: false, italic: false, bold: false }

  if (!String(process.env.RANKUP_BRUSH_FONT_URL || '').trim() && fs.existsSync(BREAK_BRUSH_FONT_PATH)) {
    const okNative = registerRankUpFontFile(BREAK_BRUSH_FONT_PATH, RANKUP_FONT_FAMILIES.brushNative)
    const okAlias = registerRankUpFontFile(BREAK_BRUSH_FONT_PATH, RANKUP_FONT_FAMILIES.brush)
    status.brush = okNative || okAlias
  }

  for (const [filename, meta] of Object.entries(RANKUP_FONTS)) {
    const dest = path.join(getFontsDir(), filename)
    if (fs.existsSync(dest)) {
      const ok = registerRankUpFontFile(dest, meta.family)
      if (meta.family === RANKUP_FONT_FAMILIES.italic) status.italic = ok
      else if (meta.family === RANKUP_FONT_FAMILIES.bold) status.bold = ok
    }
  }

  const archivoPath = path.join(BUNDLED_FONTS_DIR, 'ArchivoBlack-Regular.ttf')
  if (fs.existsSync(archivoPath)) {
    registerRankUpFontFile(archivoPath, 'ArchivoBlack-Regular')
  }

  return status
}

// Register immediately on import so Skia's GlobalFonts collection has Break Brush before any canvas boots
registerBundledRankUpFonts()

/**
 * Ensures the bundled `Break Brush.ttf` hero font and geometric HUD fonts used by
 * `rankUpThumbnail()` and `levelUpThumbnail()` are present on disk and registered
 * before rendering (single-flight, atomic writes).
 * Optional env override: `RANKUP_BRUSH_FONT_URL` for any custom TTF/OTF brush font.
 */
export function ensureRankUpFonts () {
  if (rankUpFontsInFlight) return rankUpFontsInFlight

  rankUpFontsInFlight = (async () => {
    await fsp.mkdir(getFontsDir(), { recursive: true })
    const bundled = registerBundledRankUpFonts()
    const ready = { ...bundled, downloadedAny: false }

    const customBrushUrl = String(process.env.RANKUP_BRUSH_FONT_URL || '').trim()
    if (customBrushUrl) {
      const customDest = path.join(getFontsDir(), 'RankUpBrush-Custom.ttf')
      try {
        if (!await isValidFontFile(customDest)) {
          const res = await fetch(customBrushUrl, {
            headers: { 'User-Agent': BROWSER_UA },
            signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
          })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const buf = Buffer.from(await res.arrayBuffer())
          if (!isValidFontBuffer(buf)) throw new Error('Not a valid TTF/OTF font')
          await atomicWriteFile(customDest, buf)
          ready.downloadedAny = true
        }
        ready.brush = registerRankUpFontFile(customDest, RANKUP_FONT_FAMILIES.brush)
      } catch (err) {
        getLogger().warn(`RANKUP_BRUSH_FONT_URL failed (${err.message}); using bundled Break Brush font.`, { label: '[FONTS]' })
      }
    }

    if (!ready.brush && await isValidFontFile(BREAK_BRUSH_FONT_PATH)) {
      const okNative = registerRankUpFontFile(BREAK_BRUSH_FONT_PATH, RANKUP_FONT_FAMILIES.brushNative)
      const okAlias = registerRankUpFontFile(BREAK_BRUSH_FONT_PATH, RANKUP_FONT_FAMILIES.brush)
      ready.brush = okNative || okAlias
    }

    // Only download CDN brush fallback if bundled Break Brush.ttf is somehow missing
    if (!ready.brush) {
      const fbDest = path.join(getFontsDir(), RANKUP_BRUSH_FALLBACK_FONT.filename)
      try {
        if (!await isValidFontFile(fbDest)) {
          if (!await checkInternetConnection({ useCache: true })) {
            logOfflineNoticeOnce('fonts', 'No internet connection — skipping fallback brush font download.')
          } else {
          getLogger().info(`Downloading fallback brush font ${RANKUP_BRUSH_FALLBACK_FONT.filename}...`, { label: '[FONTS]' })
          const res = await fetch(RANKUP_BRUSH_FALLBACK_FONT.url, {
            headers: { 'User-Agent': BROWSER_UA },
            signal: AbortSignal.timeout(25_000)
          })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const buf = Buffer.from(await res.arrayBuffer())
          if (!isValidFontBuffer(buf)) throw new Error('Invalid TTF/OTF binary')
          await atomicWriteFile(fbDest, buf)
          ready.downloadedAny = true
          }
        }
        if (fs.existsSync(fbDest)) ready.brushFallback = registerRankUpFontFile(fbDest, RANKUP_BRUSH_FALLBACK_FONT.family)
      } catch (err) {
        getLogger().warn(`Could not load ${RANKUP_BRUSH_FALLBACK_FONT.filename}: ${err.message}`, { label: '[FONTS]' })
      }
    }

    for (const [filename, meta] of Object.entries(RANKUP_FONTS)) {
      const dest = path.join(getFontsDir(), filename)
      try {
        if (!await isValidFontFile(dest)) {
          if (!await checkInternetConnection({ useCache: true })) {
            logOfflineNoticeOnce('fonts', 'No internet connection — skipping Rank-Up HUD font download.')
            continue
          }
          getLogger().info(`Downloading font ${filename}...`, { label: '[FONTS]' })
          const res = await fetch(meta.url, {
            headers: { 'User-Agent': BROWSER_UA },
            signal: AbortSignal.timeout(25_000)
          })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const buf = Buffer.from(await res.arrayBuffer())
          if (!isValidFontBuffer(buf)) throw new Error('Invalid TTF/OTF binary')
          await atomicWriteFile(dest, buf)
          ready.downloadedAny = true
        }
        const ok = registerRankUpFontFile(dest, meta.family)
        if (meta.family === RANKUP_FONT_FAMILIES.italic) ready.italic = ok
        else if (meta.family === RANKUP_FONT_FAMILIES.bold) ready.bold = ok
      } catch (err) {
        getLogger().warn(`Could not load ${filename}: ${err.message}`, { label: '[FONTS]' })
      }
    }

    const archivoPath = path.join(BUNDLED_FONTS_DIR, 'ArchivoBlack-Regular.ttf')
    if (fs.existsSync(archivoPath)) {
      registerRankUpFontFile(archivoPath, 'ArchivoBlack-Regular')
    }

    return ready
  })().finally(() => {
    rankUpFontsInFlight = null
  })

  return rankUpFontsInFlight
}
/* ───────────────────── On-Demand Unicode Script Font Loader ───────────────────── */

const NOTO_BASE = 'https://cdn.jsdelivr.net/gh/notofonts/notofonts.github.io/fonts'
const NOTO_CJK_BASE = 'https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/SubsetOTF'

function notoFontEntry (folder, ranges, { family } = {}) {
  const filename = `${folder}-Regular.ttf`
  return Object.freeze({
    folder,
    filename,
    family: family || folder.replace(/([a-z])([A-Z])/g, '$1 $2'),
    ranges,
    urls: Object.freeze([
      `${NOTO_BASE}/${folder}/unhinted/ttf/${filename}`,
      `${NOTO_BASE}/${folder}/hinted/ttf/${filename}`
    ])
  })
}

/**
 * Official Google Noto script font table mapped by Unicode codepoint ranges.
 * Downloaded strictly on-demand ONLY when a rendered string contains a glyph
 * missing from locally installed fonts (zero startup overhead, single-flight,
 * TTF/OTF magic-byte validated, atomic writes into `assets/fonts/`).
 */
export const UNICODE_SCRIPT_FONTS = Object.freeze([
  // Rare / decorative scripts frequently used in fancy nicknames & bios
  notoFontEntry('NotoSansCuneiform', [[0x12000, 0x1254F]]),
  notoFontEntry('NotoSansEgyptianHieroglyphs', [[0x13000, 0x1345F]]),
  notoFontEntry('NotoSansAnatolianHieroglyphs', [[0x14400, 0x1467F]]),
  notoFontEntry('NotoSansCanadianAboriginal', [[0x1400, 0x167F], [0x18B0, 0x18FF]]),
  notoFontEntry('NotoSansCherokee', [[0x13A0, 0x13FF], [0xAB70, 0xABBF]]),
  notoFontEntry('NotoSansRunic', [[0x16A0, 0x16FF]]),
  notoFontEntry('NotoSansOgham', [[0x1680, 0x169F]]),
  notoFontEntry('NotoSansCoptic', [[0x2C80, 0x2CFF]]),
  notoFontEntry('NotoSansTifinagh', [[0x2D30, 0x2D7F]]),
  notoFontEntry('NotoSansVai', [[0xA500, 0xA63F]]),
  notoFontEntry('NotoSansBamum', [[0xA6A0, 0xA6FF], [0x16800, 0x16A3F]]),
  notoFontEntry('NotoSansYi', [[0xA000, 0xA4CF]]),
  notoFontEntry('NotoSansGothic', [[0x10330, 0x1034F]]),
  notoFontEntry('NotoSansLinearB', [[0x10000, 0x100FA]]),
  notoFontEntry('NotoMusic', [[0x1D100, 0x1D1FF]], { family: 'Noto Music' }),

  // World scripts (Middle Eastern, South Asian, SE Asian, African, Caucasian)
  notoFontEntry('NotoSansArmenian', [[0x0530, 0x058F], [0xFB13, 0xFB17]]),
  notoFontEntry('NotoSansHebrew', [[0x0590, 0x05FF], [0xFB1D, 0xFB4F]]),
  notoFontEntry('NotoSansArabic', [[0x0600, 0x06FF], [0x0750, 0x077F], [0x08A0, 0x08FF], [0xFB50, 0xFDFF], [0xFE70, 0xFEFF]]),
  notoFontEntry('NotoSansSyriac', [[0x0700, 0x074F]]),
  notoFontEntry('NotoSansThaana', [[0x0780, 0x07BF]]),
  notoFontEntry('NotoSansDevanagari', [[0x0900, 0x097F], [0xA8E0, 0xA8FF]]),
  notoFontEntry('NotoSansBengali', [[0x0980, 0x09FF]]),
  notoFontEntry('NotoSansGurmukhi', [[0x0A00, 0x0A7F]]),
  notoFontEntry('NotoSansGujarati', [[0x0A80, 0x0AFF]]),
  notoFontEntry('NotoSansOriya', [[0x0B00, 0x0B7F]]),
  notoFontEntry('NotoSansTamil', [[0x0B80, 0x0BFF]]),
  notoFontEntry('NotoSansTelugu', [[0x0C00, 0x0C7F]]),
  notoFontEntry('NotoSansKannada', [[0x0C80, 0x0CFF]]),
  notoFontEntry('NotoSansMalayalam', [[0x0D00, 0x0D7F]]),
  notoFontEntry('NotoSansSinhala', [[0x0D80, 0x0DFF]]),
  notoFontEntry('NotoSansThai', [[0x0E00, 0x0E7F]]),
  notoFontEntry('NotoSansLao', [[0x0E80, 0x0EFF]]),
  notoFontEntry('NotoSerifTibetan', [[0x0F00, 0x0FFF]]),
  notoFontEntry('NotoSansMyanmar', [[0x1000, 0x109F]]),
  notoFontEntry('NotoSansGeorgian', [[0x10A0, 0x10FF], [0x1C90, 0x1CBF], [0x2D00, 0x2D2F]]),
  notoFontEntry('NotoSansEthiopic', [[0x1200, 0x139F], [0x2D80, 0x2DDF], [0xAB00, 0xAB2F]]),
  notoFontEntry('NotoSansKhmer', [[0x1780, 0x17FF], [0x19E0, 0x19FF]]),
  notoFontEntry('NotoSansMongolian', [[0x1800, 0x18AF]]),
  notoFontEntry('NotoSansJavanese', [[0xA980, 0xA9DF]]),
  notoFontEntry('NotoSansBalinese', [[0x1B00, 0x1B7F]]),
  notoFontEntry('NotoSansTagalog', [[0x1700, 0x171F]]),

  // CJK (Japanese Kana, Korean Hangul, CJK Unified Ideographs / Punctuation)
  Object.freeze({
    folder: 'NotoSansJP',
    filename: 'NotoSansJP-Regular.otf',
    family: 'Noto Sans JP',
    ranges: [[0x3040, 0x30FF], [0x31F0, 0x31FF], [0xFF65, 0xFF9F]],
    urls: Object.freeze([`${NOTO_CJK_BASE}/JP/NotoSansJP-Regular.otf`])
  }),
  Object.freeze({
    folder: 'NotoSansKR',
    filename: 'NotoSansKR-Regular.otf',
    family: 'Noto Sans KR',
    ranges: [[0x1100, 0x11FF], [0x3130, 0x318F], [0xAC00, 0xD7AF]],
    urls: Object.freeze([`${NOTO_CJK_BASE}/KR/NotoSansKR-Regular.otf`])
  }),
  Object.freeze({
    folder: 'NotoSansSC',
    filename: 'NotoSansSC-Regular.otf',
    family: 'Noto Sans SC',
    ranges: [
      [0x2E80, 0x303F], [0x3100, 0x33FF], [0x3400, 0x4DBF], [0x4E00, 0x9FFF],
      [0xF900, 0xFAFF], [0xFE10, 0xFE1F], [0xFE30, 0xFE4F], [0xFE50, 0xFE6F], [0xFF00, 0xFF64]
    ],
    urls: Object.freeze([`${NOTO_CJK_BASE}/SC/NotoSansSC-Regular.otf`])
  })
])

/**
 * Automatic catch-all GNU Unifont fallback fonts (BMP Plane 0 + Upper Planes 1-2).
 * Only downloaded when a rendered glyph is not covered by SF-Pro, Noto, or any system font.
 */
export const UNIFONT_FALLBACK_FONTS = Object.freeze({
  bmp: Object.freeze({
    folder: 'Unifont',
    filename: 'Unifont-BMP.otf',
    family: 'Unifont',
    urls: Object.freeze([
      'https://ftp.gnu.org/gnu/unifont/unifont-18.0.02/unifont-18.0.02.otf',
      'https://unifoundry.com/pub/unifont/unifont-17.0.04/font-builds/unifont-17.0.04.otf',
      'https://github.com/multitheftauto/unifont/releases/download/v16.0.04/unifont-16.0.04.otf'
    ])
  }),
  upper: Object.freeze({
    folder: 'UnifontUpper',
    filename: 'Unifont-Upper.otf',
    family: 'Unifont Upper',
    urls: Object.freeze([
      'https://ftp.gnu.org/gnu/unifont/unifont-18.0.02/unifont_upper-18.0.02.otf',
      'https://unifoundry.com/pub/unifont/unifont-17.0.04/font-builds/unifont_upper-17.0.04.otf',
      'https://github.com/multitheftauto/unifont/releases/download/v16.0.04/unifont-SMP-Upper-16.0.04.otf'
    ])
  })
})

/**
 * Resolves the catch-all GNU Unifont entry covering a Unicode codepoint (BMP vs Upper planes).
 * @param {number} codePoint
 */
export function resolveFallbackFontForCodePoint (codePoint) {
  const cp = Number(codePoint)
  if (!Number.isFinite(cp) || cp < 0 || cp > 0x10FFFF) return null
  return cp <= 0xFFFF ? UNIFONT_FALLBACK_FONTS.bmp : UNIFONT_FALLBACK_FONTS.upper
}

const scriptFontInFlight = new Map()
const scriptFontCooldown = new Map()

/**
 * Finds the official Noto script font metadata covering a Unicode codepoint, or `null`.
 * @param {number} codePoint
 */
export function resolveScriptFontForCodePoint (codePoint) {
  const cp = Number(codePoint)
  if (!Number.isFinite(cp) || cp < 0) return null
  for (const entry of UNICODE_SCRIPT_FONTS) {
    for (const [lo, hi] of entry.ranges) {
      if (cp >= lo && cp <= hi) return entry
    }
  }
  return null
}

/**
 * Ensures the official Noto script font for a missing codepoint is downloaded into
 * `assets/fonts/` (single-flight per font, magic-byte validated, atomic write, 5m failure cooldown).
 *
 * @param {number} codePoint
 * @returns {Promise<{ file: string, family: string, downloaded: boolean }|null>}
 */
async function ensureFontEntry (entry, { label = 'Unicode script font', fetchImpl = globalThis.fetch, lookupImpl } = {}) {
  if (!entry) return null

  const dest = path.join(getFontsDir(), entry.filename)
  if (await isValidFontFile(dest)) {
    return { file: dest, family: entry.family, downloaded: false }
  }

  const cooldownUntil = scriptFontCooldown.get(entry.filename) || 0
  if (Date.now() < cooldownUntil) return null

  if (scriptFontInFlight.has(entry.filename)) {
    return scriptFontInFlight.get(entry.filename)
  }

  const job = (async () => {
    if (!await checkInternetConnection({ useCache: true, lookupImpl })) {
      logOfflineNoticeOnce(
        'fonts',
        `No internet connection — cannot download missing ${label} (${entry.filename}); using locally installed fonts.`,
      )
      return null
    }

    await fsp.mkdir(getFontsDir(), { recursive: true })
    let lastErr = null
    for (const url of entry.urls) {
      try {
        getLogger().info(`📦 Downloading missing ${label} ${entry.filename}...`, { label: '[FONTS]' })
        const res = await fetchImpl(url, {
          headers: { 'User-Agent': BROWSER_UA },
          signal: AbortSignal.timeout(35_000)
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const buf = Buffer.from(await res.arrayBuffer())
        if (!isValidFontBuffer(buf)) throw new Error('Downloaded file is not a valid TTF/OTF font')
        await atomicWriteFile(dest, buf)
        scriptFontCooldown.delete(entry.filename)
        getLogger().success(`✅ ${label} ${entry.filename} ready.`, { label: '[FONTS]' })
        return { file: dest, family: entry.family, downloaded: true }
      } catch (err) {
        lastErr = err
      }
    }
    scriptFontCooldown.set(entry.filename, Date.now() + FAILURE_COOLDOWN_MS)
    getLogger().warn(
      `⚠️ Could not download ${label} ${entry.filename}: ${lastErr?.message || 'unknown error'}`,
      { label: '[FONTS]' }
    )
    return null
  })().finally(() => {
    scriptFontInFlight.delete(entry.filename)
  })

  scriptFontInFlight.set(entry.filename, job)
  return job
}

export async function ensureFontForCodePoint (codePoint, opts = {}) {
  const entry = resolveScriptFontForCodePoint(codePoint)
  if (!entry) return null
  return ensureFontEntry(entry, { label: 'Unicode script font', ...opts })
}

export async function ensureUnifontForCodePoint (codePoint, opts = {}) {
  if (getConfig().enableUnifontFallback === false) return null
  const entry = resolveFallbackFontForCodePoint(codePoint)
  if (!entry) return null
  return ensureFontEntry(entry, { label: 'GNU Unifont catch-all font', ...opts })
}

/**
 * Ensures on-demand script fonts (and optional GNU Unifont catch-all fallback)
 * for missing codepoints in a grapheme cluster.
 * @param {number[]} codePoints
 * @param {{ allowUnifont?: boolean, forceUnifont?: boolean }} [options]
 * @returns {Promise<Array<{ file: string, family: string, downloaded: boolean }>>}
 */
export async function ensureFontsForCodePoints (codePoints = [], { allowUnifont = false, forceUnifont = false } = {}) {
  const seenFiles = new Set()
  const results = []
  for (const cp of codePoints) {
    const entry = forceUnifont
      ? (getConfig().enableUnifontFallback === false ? null : resolveFallbackFontForCodePoint(cp))
      : (resolveScriptFontForCodePoint(cp) || (allowUnifont && getConfig().enableUnifontFallback !== false ? resolveFallbackFontForCodePoint(cp) : null))
    if (!entry || seenFiles.has(entry.filename)) continue
    seenFiles.add(entry.filename)
    const loaded = await ensureFontEntry(entry, {
      label: forceUnifont || entry.folder?.startsWith('Unifont') ? 'GNU Unifont catch-all font' : 'Unicode script font',
    })
    if (loaded) results.push(loaded)
  }
  return results
}
