/**
 * @module renderer/emoji/apple-assets
 * Ensures the Apple emoji artwork pack (a codepoint -> base64 PNG/SVG map)
 * exists on disk, downloading it from Google Drive on demand since it is
 * too large to keep in the repository. Used by `appleJsonProvider` in
 * `./providers.js`.
 */

import fs from 'fs'
import path from 'path'
import { getConfig, getLogger } from "../../core/config.js";
import { DEFAULT_CACHE_DIR } from "../../core/paths.js";

const fsp = fs.promises

/**
 * Google Drive file ID hosting the Apple emoji artwork pack.
 * @type {string}
 */
const APPLE_EMOJI_DRIVE_FILE_ID = '1ocS7IhhZ-63SwFsBgYQzS02GuK1HJPqK'

/**
 * Absolute path where the downloaded Apple emoji artwork pack is stored.
 * @type {string}
 */
export const getAppleEmojiJsonPath = () => path.join(getConfig().cacheDir, 'emoji-apple-image.json')
export const APPLE_EMOJI_JSON_PATH = path.join(DEFAULT_CACHE_DIR, 'emoji-apple-image.json')

/**
 * Scratch path used while downloading. The finished download is renamed
 * into {@link APPLE_EMOJI_JSON_PATH} so a crash mid-download never leaves
 * a half-written pack behind.
 * @type {string}
 */
const getDownloadTempPath = (destPath) => path.join(path.dirname(destPath), `.emoji-apple-image.${process.pid}.download`)

/**
 * How long a failed download attempt is remembered before another one is
 * allowed, so a fully offline bot does not retry on every single emoji
 * lookup. Mirrors EmojiManager's own negative-cache window. Bypassable
 * with `{ force: true }`.
 * @type {number}
 */
const FAILURE_COOLDOWN_MS = 10 * 60 * 1000

/** @type {Promise<string|null>|null} */
let inFlight = null
/** @type {number} */
let cooldownUntil = 0
/** @type {boolean} */
let failureAlertSent = false

/**
 * Ensures the Apple emoji artwork pack exists on disk, downloading it from
 * Google Drive when missing or invalid. Concurrent callers share the same
 * in-flight attempt, and a failed attempt is not retried again until the
 * cooldown window passes unless `force` is set. Safe to call as often as
 * needed — this is what both the proactive "warm up on construction" path
 * and the lazy "check while reading" path in `providers.js` call into.
 * @param {object} [options]
 * @param {boolean} [options.force=false] - Re-download even if a valid file already exists or a cooldown is active.
 * @returns {Promise<string|null>} The pack's file path once available, or null if it could not be secured.
 */
export function ensureAppleEmojiJson (options = {}) {
  const force = Boolean(options.force)
  if (inFlight) return inFlight
  if (!force && Date.now() < cooldownUntil) return Promise.resolve(null)

  inFlight = attempt(force).finally(() => { inFlight = null })
  return inFlight
}

/**
 * Runs one ensure attempt: reuses a valid local file, or downloads a fresh
 * copy from Google Drive. Updates the failure cooldown and sends the
 * one-time failure email alert when a download attempt fails.
 * @param {boolean} force - Whether to skip the "already valid" shortcut.
 * @returns {Promise<string|null>} The pack's file path, or null on failure.
 */
async function attempt (force) {
  try {
    const destPath = getAppleEmojiJsonPath()
    if (!force && await looksValid(destPath)) return destPath

    getLogger().info('📦 Downloading Apple emoji artwork pack...')
    await downloadToDestination(destPath)
    getLogger().success('✅ Apple emoji artwork pack ready')
    cooldownUntil = 0
    failureAlertSent = false
    return destPath
  } catch (error) {
    cooldownUntil = Date.now() + FAILURE_COOLDOWN_MS
    getLogger().error(`❌ Failed to download Apple emoji artwork pack: ${error.message}`)
    await alertFailure(error)
    return null
  }
}

/**
 * Checks whether a file exists and looks like a complete top-level JSON
 * object, without paying the cost of a full `JSON.parse` on a ~30MB file.
 * @param {string} file - Path to check.
 * @returns {Promise<boolean>} True when the file is present and structurally plausible.
 */
async function looksValid (file) {
  let handle
  try {
    handle = await fsp.open(file, 'r')
    const { size } = await handle.stat()
    if (size < 2) return false

    const headSize = Math.min(8, size)
    const head = Buffer.alloc(headSize)
    await handle.read(head, 0, headSize, 0)

    const tailSize = Math.min(8, size)
    const tail = Buffer.alloc(tailSize)
    await handle.read(tail, 0, tailSize, size - tailSize)

    return looksLikeJsonObject(head, tail)
  } catch {
    return false
  } finally {
    await handle?.close()
  }
}

/**
 * Checks whether a head/tail byte pair looks like the start and end of a
 * JSON object (`{ ... }`), tolerant of surrounding whitespace.
 * @param {Buffer} head - The first few bytes of the content.
 * @param {Buffer} tail - The last few bytes of the content.
 * @returns {boolean} True when the shape looks plausible.
 */
function looksLikeJsonObject (head, tail) {
  return head.toString('utf8').trimStart().startsWith('{') && tail.toString('utf8').trimEnd().endsWith('}')
}

/**
 * Downloads the Apple emoji artwork pack from Google Drive to a temp file
 * and atomically renames it into {@link APPLE_EMOJI_JSON_PATH} on success.
 * @returns {Promise<void>}
 */
async function downloadToDestination (destPath = getAppleEmojiJsonPath()) {
  const buffer = await fetchGoogleDriveFile(APPLE_EMOJI_DRIVE_FILE_ID)
  if (!looksLikeJsonObject(buffer.subarray(0, 8), buffer.subarray(-8))) {
    throw new Error('Downloaded file does not look like the expected JSON pack')
  }

  const tmpPath = getDownloadTempPath(destPath)
  await fsp.mkdir(path.dirname(destPath), { recursive: true })
  try {
    await fsp.writeFile(tmpPath, buffer)
    await fsp.rename(tmpPath, destPath)
  } catch (err) {
    await fsp.rm(tmpPath, { force: true }).catch(() => {})
    throw err
  }
}

/**
 * Fetches a Google Drive file by ID. Requests the direct-download host
 * with a bypass token first, which skips Drive's "can't scan this file
 * for viruses" interstitial for most files, and falls back to scraping a
 * confirm token from the legacy interstitial page if that still returns
 * an HTML page instead of the file.
 * @param {string} fileId - The Google Drive file ID.
 * @returns {Promise<Buffer>} The downloaded file content.
 */
async function fetchGoogleDriveFile (fileId) {
  let response = await fetch(`https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`)
  if (!response.ok) throw new Error(`Google Drive responded with HTTP ${response.status}`)

  if (isHtmlResponse(response)) {
    response = await fetch(await resolveLegacyConfirmUrl(fileId))
    if (!response.ok) throw new Error(`Google Drive responded with HTTP ${response.status} after confirmation`)
    if (isHtmlResponse(response)) throw new Error('Google Drive returned a web page instead of file content')
  }

  return Buffer.from(await response.arrayBuffer())
}

/**
 * Checks whether a fetch Response is an HTML page rather than raw file
 * bytes, based on its content-type header.
 * @param {Response} response - The response to inspect.
 * @returns {boolean} True when the content-type indicates HTML.
 */
function isHtmlResponse (response) {
  return String(response.headers.get('content-type') || '').includes('text/html')
}

/**
 * Fetches Google Drive's legacy virus-scan warning page and extracts the
 * confirm token needed to retrieve the actual file. Used only as a
 * fallback when the modern direct-download host still serves HTML.
 * @param {string} fileId - The Google Drive file ID.
 * @returns {Promise<string>} A URL expected to return the raw file on the next request.
 */
async function resolveLegacyConfirmUrl (fileId) {
  const response = await fetch(`https://drive.google.com/uc?export=download&id=${fileId}`)
  const html = await response.text()
  const confirmMatch = html.match(/confirm=([0-9A-Za-z_-]+)/)
  const confirmToken = confirmMatch ? confirmMatch[1] : 't'
  return `https://drive.google.com/uc?export=download&id=${fileId}&confirm=${confirmToken}`
}

/**
 * Sends a one-time email alert when the Apple emoji artwork pack cannot be
 * downloaded, so the failure is noticed even if nobody is watching logs.
 * Resets automatically the next time a download succeeds.
 * @param {Error} error - The error that caused the download to fail.
 * @returns {Promise<void>}
 */
async function alertFailure (error) {
  if (failureAlertSent) return
  failureAlertSent = true

  try {
    const subject = '⚠️ Renderer: Apple emoji pack download failed'
    const html = buildFailureEmailHtml(error)
    await getConfig().onEmojiAlert?.(subject, html)
  } catch (mailError) {
    getLogger().error(`❌ Failed to send Apple emoji pack failure email: ${mailError.message}`)
  }
}

/**
 * Builds the HTML body for the Apple emoji pack failure alert email.
 * @param {Error} error - The error that caused the download to fail.
 * @returns {string} A complete HTML document for the email body.
 */
function buildFailureEmailHtml (error) {
  return `
<!DOCTYPE html>
<html>
<body style="margin: 0; padding: 0; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #f4f4f4;">
  <div style="max-width: 600px; margin: 20px auto; background: #ffffff; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,0.1); border: 1px solid #e0e0e0;">

    <div style="background-color: #ff9800; padding: 25px; text-align: center;">
      <h1 style="margin: 0; color: #ffffff; font-size: 24px; text-shadow: 0 1px 2px rgba(0,0,0,0.2);">⚠️ ATTENTION!</h1>
      <p style="margin: 5px 0 0; color: #fff3e0; font-size: 14px;">Apple emoji artwork pack could not be downloaded</p>
    </div>

    <div style="padding: 15px; background-color: #fff8e1; border-bottom: 1px solid #ffe0b2; color: #795548; font-size: 13px; text-align: center;">
      The renderer will keep working using its fallback emoji providers, but Apple-style artwork is unavailable until this is fixed.
    </div>

    <div style="padding: 20px;">
      <h3 style="margin-top: 0; color: #333; font-size: 16px;">📦 Error details</h3>
      <div style="background-color: #1e1e1e; color: #d4d4d4; padding: 15px; border-radius: 6px; overflow-x: auto; font-family: 'Courier New', Courier, monospace; font-size: 12px; line-height: 1.5;">
        <pre style="margin: 0; white-space: pre-wrap;">${escapeHtml(error.stack || error.message)}</pre>
      </div>
    </div>

    <div style="background-color: #f8f9fa; padding: 15px; text-align: center; border-top: 1px solid #e0e0e0;">
      <p style="margin: 0; font-size: 11px; color: #999;">
        ${process.platform} • ${new Date().toISOString()}
      </p>
    </div>
  </div>
</body>
</html>`
}

/**
 * Escapes text for safe interpolation into an HTML document.
 * @param {string} text - Raw text to escape.
 * @returns {string} HTML-safe text.
 */
function escapeHtml (text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}
