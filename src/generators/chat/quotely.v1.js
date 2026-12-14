/**
 * Custom Self-Hosted Quotely Chat Bubble & Sticker Renderer (`@napi-rs/canvas`).
 *
 * Zero external quotely APIs. Built for maximum developer ergonomics & customization:
 *  - Single-bubble shorthand OR up to 10 customizable bubbles (`bubbles: [...]`)
 *  - Every bubble inherits top-level defaults and can override any individual property
 *  - Solid colors & multi-color gradients (linear, radial, named presets, `"rainbow"`)
 *    supported on background, bubbles, borders, avatar rings, nametags, messages,
 *    timestamps, photo borders, and quoted reply blocks
 *  - Avatar with optional ring (none / solid / gradient / rainbow) & initials fallback
 *  - Photo attachments with 3 border modes: `"none"` (borderless), `"full"` (all sides),
 *    and `"tb"` / `"vertical"` (top & bottom border only, zero side border)
 *  - Quoted reply section with quoted user nametag, quoted text, accent bar & quoted image preview
 *  - Automatic grapheme-safe word wrapping & tight bubble auto-sizing
 *  - Full Unicode + Apple Emoji rendering via `getSharedRenderer()` (§5.1.5)
 *  - 720p to 8K quality presets (default: `"4k"`), OOM-guarded via `heavy.run()` (§5.4, §5.6)
 */

import { createCanvas } from "@napi-rs/canvas";
import { createGenerator } from "../../core/builder.js";
import { resolveScaledDimensions, QUALITY_PRESETS } from "../../core/quality.js";
import { NAMED_GRADIENTS as QUOTELY_GRADIENTS, parsePaintSpec, resolveCanvasPaint, resolveSolidFallbackColor, isDarkPaint } from "../../core/paint.js";
import { loadMediaImage, isSafeRemoteUrl as isSafeRemoteImageUrl, drawCover, drawFittedImage, drawDefaultPersonAvatar, drawDefaultGroupAvatar, roundRectPath } from "../../core/media.js";
import { drawWatermark } from "../../core/watermark.js";
import { getSharedRenderer, BUNDLED_FONT_ALIASES as QUOTELY_FONTS, resolveFontFamily as resolveQuotelyFont, ensureBundledFontsRegistered } from "../../renderer/index.js";

export const LOGICAL_BASE_WIDTH = 1080;
export const MAX_QUOTELY_BUBBLES = 10;
export const QUOTELY_QUALITIES = QUALITY_PRESETS;
export { QUOTELY_FONTS, resolveQuotelyFont, QUOTELY_GRADIENTS, parsePaintSpec, resolveCanvasPaint, isSafeRemoteImageUrl };

/**
 * Grapheme-safe auto word-wrapping powered by `UnicodeRenderer.measure()`.
 * Handles emojis, fancy Unicode fonts, explicit newlines, and ultra-long unbroken tokens.
 */
async function wrapUnicodeLines(renderer, ctx, text, maxWidth, fontOpts, maxLines = 60) {
  const raw = String(text ?? "").replace(/\r\n/g, "\n");
  if (!raw.trim()) return [];
  const paragraphs = raw.split("\n");
  const lines = [];

  for (const para of paragraphs) {
    if (lines.length >= maxLines) break;
    if (!para.trim()) {
      lines.push({ text: "", width: 0, isBlank: true });
      continue;
    }

    const words = para.split(/(\s+)/);
    let current = "";
    let currentW = 0;

    for (const token of words) {
      if (!token) continue;
      if (!current && /^\s+$/.test(token)) continue;

      const candidate = current ? current + token : token;
      const measured = await renderer.measure(ctx, candidate, fontOpts);
      if (measured.width <= maxWidth) {
        current = candidate;
        currentW = measured.width;
        continue;
      }

      if (current.trimEnd()) {
        const trimmed = current.trimEnd();
        const tm = await renderer.measure(ctx, trimmed, fontOpts);
        lines.push({ text: trimmed, width: tm.width });
        if (lines.length >= maxLines) break;
        current = "";
        currentW = 0;
      }

      const cleanTok = token.trimStart();
      if (!cleanTok) continue;
      const tokM = await renderer.measure(ctx, cleanTok, fontOpts);
      if (tokM.width <= maxWidth) {
        current = cleanTok;
        currentW = tokM.width;
        continue;
      }

      // Break single oversized word by grapheme clusters (never splits emojis/surrogates)
      let chunk = "";
      let chunkW = 0;
      for (const g of renderer.segment(cleanTok)) {
        const nextChunk = chunk + g;
        const gm = await renderer.measure(ctx, nextChunk, fontOpts);
        if (gm.width > maxWidth && chunk) {
          lines.push({ text: chunk, width: chunkW });
          if (lines.length >= maxLines) break;
          chunk = g;
          chunkW = (await renderer.measure(ctx, g, fontOpts)).width;
        } else {
          chunk = nextChunk;
          chunkW = gm.width;
        }
      }
      if (lines.length >= maxLines) break;
      current = chunk;
      currentW = chunkW;
    }

    if (current && lines.length < maxLines) {
      const trimmed = current.trimEnd();
      if (trimmed) {
        const tm = await renderer.measure(ctx, trimmed, fontOpts);
        lines.push({ text: trimmed, width: tm.width });
      }
    }
  }

  return lines;
}

function normalizePhotoBorderMode(mode) {
  const m = String(mode ?? "full").trim().toLowerCase();
  if (["none", "borderless", "false", "0", "fullbleed", "bleed"].includes(m)) return "none";
  if (["tb", "vertical", "top-bottom", "topbottom", "y", "noside", "no-side"].includes(m)) return "tb";
  return "full";
}

function normalizeAvatarRing(bubble, defaults) {
  const rawRing = bubble.avatarRing !== undefined ? bubble.avatarRing : defaults.avatarRing;
  const explicitColor = bubble.avatarRingColor ?? defaults.avatarRingColor ?? null;
  const explicitWidth = bubble.avatarRingWidth ?? defaults.avatarRingWidth;
  const explicitGap = bubble.avatarRingGap ?? defaults.avatarRingGap;

  if (rawRing === false) {
    return { enabled: false, color: null, width: 0, gap: 0 };
  }
  if (rawRing && typeof rawRing === "object") {
    return {
      enabled: rawRing.enabled !== false,
      color: rawRing.color || explicitColor || "rainbow",
      width: Math.max(2, Number(rawRing.width ?? explicitWidth ?? 7)),
      gap: Math.max(0, Number(rawRing.gap ?? explicitGap ?? 4)),
    };
  }
  const enabled = rawRing === true || Boolean(explicitColor);
  return {
    enabled,
    color: explicitColor || "rainbow",
    width: Math.max(2, Number(explicitWidth ?? 7)),
    gap: Math.max(0, Number(explicitGap ?? 4)),
  };
}

function normalizeShadow(bubble, defaults) {
  const raw = bubble.shadow !== undefined ? bubble.shadow : defaults.shadow;
  const color = bubble.shadowColor ?? defaults.shadowColor ?? "rgba(0, 0, 0, 0.24)";
  if (raw === false) {
    return { enabled: false, color: "transparent", blur: 0, offsetX: 0, offsetY: 0 };
  }
  if (raw && typeof raw === "object") {
    return {
      enabled: raw.enabled !== false,
      color: resolveSolidFallbackColor(raw.color ?? color, "rgba(0, 0, 0, 0.24)"),
      blur: Math.max(0, Number(raw.blur ?? 26)),
      offsetX: Number(raw.offsetX ?? 0),
      offsetY: Number(raw.offsetY ?? 10),
    };
  }
  return {
    enabled: true,
    color: resolveSolidFallbackColor(color, "rgba(0, 0, 0, 0.24)"),
    blur: Math.max(0, Number(bubble.shadowBlur ?? defaults.shadowBlur ?? 26)),
    offsetX: Number(bubble.shadowOffsetX ?? defaults.shadowOffsetX ?? 0),
    offsetY: Number(bubble.shadowOffsetY ?? defaults.shadowOffsetY ?? 10),
  };
}

function normalizeQuotedConfig(rawQuoted, defaults, bubbleDark) {
  if (!rawQuoted || typeof rawQuoted !== "object") return null;
  const dq = defaults.quoted && typeof defaults.quoted === "object" ? defaults.quoted : {};
  const qName = String(rawQuoted.name ?? rawQuoted.author ?? rawQuoted.number ?? "").trim();
  const qText = String(rawQuoted.text ?? rawQuoted.message ?? "").trim();
  const qImage = rawQuoted.image ?? rawQuoted.photo ?? rawQuoted.preview ?? null;
  if (!qName && !qText && !qImage) return null;

  const defaultNameColor = rawQuoted.nameColor ?? dq.nameColor ?? (bubbleDark ? "#38bdf8" : "#ea580c");
  return {
    name: qName,
    text: qText,
    image: qImage,
    nameColor: defaultNameColor,
    nameFont: resolveQuotelyFont(rawQuoted.nameFont ?? dq.nameFont ?? defaults.nameFont, "SF-Pro"),
    nameFontSize: Math.max(18, Math.min(72, Number(rawQuoted.nameFontSize ?? dq.nameFontSize ?? 32))),
    nameWeight: Number(rawQuoted.nameWeight ?? dq.nameWeight ?? 700),
    nameItalic: Boolean(rawQuoted.nameItalic ?? dq.nameItalic ?? false),
    textColor: rawQuoted.textColor ?? rawQuoted.messageColor ?? dq.textColor ?? (bubbleDark ? "#cbd5e1" : "#374151"),
    font: resolveQuotelyFont(rawQuoted.font ?? rawQuoted.textFont ?? dq.font ?? defaults.font, "SF-Pro"),
    textFontSize: Math.max(18, Math.min(72, Number(rawQuoted.textFontSize ?? rawQuoted.fontSize ?? dq.textFontSize ?? 30))),
    textWeight: Number(rawQuoted.textWeight ?? dq.textWeight ?? 400),
    textItalic: Boolean(rawQuoted.textItalic ?? dq.textItalic ?? false),
    backgroundColor:
      rawQuoted.backgroundColor ??
      rawQuoted.bg ??
      dq.backgroundColor ??
      (bubbleDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)"),
    barColor: rawQuoted.barColor ?? dq.barColor ?? defaultNameColor,
    barWidth: Math.max(4, Math.min(18, Number(rawQuoted.barWidth ?? dq.barWidth ?? 8))),
    radius: Math.max(8, Math.min(32, Number(rawQuoted.radius ?? dq.radius ?? 18))),
    imageSize: Math.max(56, Math.min(160, Number(rawQuoted.imageSize ?? dq.imageSize ?? 94))),
    maxLines: Math.max(1, Math.min(6, Number(rawQuoted.maxLines ?? dq.maxLines ?? 3))),
  };
}

function normalizeBubbleConfig(rawBubble, defaults) {
  const b = { ...defaults, ...(rawBubble || {}) };
  const bubbleColor = b.bubbleColor ?? "#ffffff";
  const bubbleDark = isDarkPaint(bubbleColor);

  const name = b.showName === false ? "" : String(b.name ?? b.nametag ?? b.number ?? "").trim();
  const subName = b.showName === false ? "" : String(b.subName ?? b.tag ?? "").trim();
  const text = String(b.text ?? b.message ?? "").trim();

  let timestamp = "";
  if (b.timestamp === true) {
    const now = new Date();
    timestamp = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  } else if (typeof b.timestamp === "string" && b.timestamp.trim()) {
    timestamp = b.timestamp.trim();
  }

  return {
    side: String(b.side || "left").toLowerCase() === "right" ? "right" : "left",
    showAvatar: b.showAvatar !== false,
    avatar: b.avatar ?? null,
    avatarSize: Math.max(56, Math.min(180, Number(b.avatarSize || 108))),
    avatarAlign: ["top", "center", "bottom"].includes(String(b.avatarAlign || "top").toLowerCase())
      ? String(b.avatarAlign || "top").toLowerCase()
      : "top",
    avatarRing: normalizeAvatarRing(rawBubble || {}, defaults),
    avatarType: String(b.avatarType || "person").toLowerCase(),
    avatarFallbackColor: b.avatarFallbackColor ?? "aurora",

    bubbleColor,
    bubbleImage: b.bubbleImage ?? b.bubbleBgImage ?? null,
    bubbleImageFit: String(b.bubbleImageFit || "cover").toLowerCase(),
    bubbleImagePosition: String(b.bubbleImagePosition || "center").toLowerCase(),
    bubbleImageBlur: Math.max(0, Math.min(40, Number(b.bubbleImageBlur ?? 0))),
    bubbleImageOpacity: Math.max(0, Math.min(1, Number.isFinite(Number(b.bubbleImageOpacity)) ? Number(b.bubbleImageOpacity) : 1)),
    bubbleImageOverlay: b.bubbleImageOverlay ?? null,
    bubbleBorderColor: b.bubbleBorderColor ?? null,
    bubbleBorderWidth: Math.max(0, Number(b.bubbleBorderWidth ?? (b.bubbleBorderColor ? 3 : 0))),
    bubbleRadius: Math.max(12, Math.min(64, Number(b.bubbleRadius ?? 36))),
    bubbleDark,

    name,
    subName,
    nameColor: b.nameColor ?? (bubbleDark ? "#fb923c" : "#ea580c"),
    nameFont: resolveQuotelyFont(b.nameFont ?? b.font, "SF-Pro"),
    nameFontSize: Math.max(20, Math.min(84, Number(b.nameFontSize ?? 40))),
    nameWeight: Number(b.nameWeight ?? 700),
    nameItalic: Boolean(b.nameItalic ?? false),

    text,
    textColor: b.textColor ?? b.messageColor ?? (bubbleDark ? "#f8fafc" : "#111827"),
    font: resolveQuotelyFont(b.font ?? b.messageFont, "SF-Pro"),
    textFontSize: Math.max(20, Math.min(88, Number(b.textFontSize ?? b.messageFontSize ?? b.fontSize ?? 44))),
    textWeight: Number(b.textWeight ?? b.messageWeight ?? 600),
    textItalic: Boolean(b.textItalic ?? b.messageItalic ?? false),

    timestamp,
    timestampColor: b.timestampColor ?? (bubbleDark ? "#94a3b8" : "#6b7280"),
    timestampFont: resolveQuotelyFont(b.timestampFont ?? b.font, "SF-Pro"),
    timestampSize: Math.max(16, Math.min(56, Number(b.timestampSize ?? b.timestampFontSize ?? 26))),
    timestampWeight: Number(b.timestampWeight ?? 500),
    timestampAlign: String(b.timestampAlign || "right").toLowerCase() === "left" ? "left" : "right",

    photo: b.photo ?? b.image ?? null,
    photoBorder: normalizePhotoBorderMode(b.photoBorder ?? b.photoBorderMode ?? "full"),
    photoBorderColor: b.photoBorderColor ?? (bubbleDark ? "rgba(255,255,255,0.14)" : "rgba(15,23,42,0.12)"),
    photoBorderWidth: Math.max(0, Math.min(24, Number(b.photoBorderWidth ?? 2))),
    photoRadius: Math.max(0, Math.min(48, Number(b.photoRadius ?? 18))),
    photoMaxHeight: Math.max(180, Math.min(1100, Number(b.photoMaxHeight ?? 540))),
    photoPosition: String(b.photoPosition || "above").toLowerCase() === "below" ? "below" : "above",

    quoted: normalizeQuotedConfig(rawBubble?.quoted ?? (rawBubble === undefined ? defaults.quoted : null), defaults, bubbleDark),
    shadow: normalizeShadow(rawBubble || {}, defaults),
  };
}


/**
 * Generates a fully customizable single- or multi-bubble (1–10) Quotely PNG Buffer.
 *
 * @param {Object} options - Top-level defaults & optional `bubbles[]` (max 10).
 * @returns {Promise<Buffer>} Lossless PNG Buffer (transparent background by default).
 */
async function renderQuotelyV1(options = {}) {
  ensureBundledFontsRegistered();
  const bgLooksLikeImage =
    Buffer.isBuffer(options.background) ||
    (typeof options.background === "string" && /^https?:\/\//i.test(options.background.trim())) ||
    (typeof options.background === "object" && options.background !== null && Boolean(options.background.width && options.background.height));
  const backgroundImageInput = options.backgroundImage ?? options.bgImage ?? (bgLooksLikeImage ? options.background : null);
  const background = bgLooksLikeImage ? "transparent" : (options.background ?? "transparent");
  const backgroundFit = String(options.backgroundFit ?? options.bgFit ?? "cover").toLowerCase();
  const backgroundPosition = String(options.backgroundPosition ?? options.bgPosition ?? "center").toLowerCase();
  const backgroundBlur = Math.max(0, Math.min(40, Number(options.backgroundBlur ?? options.bgBlur ?? 0)));
  const backgroundOpacity = Math.max(
    0,
    Math.min(1, Number.isFinite(Number(options.backgroundOpacity ?? options.bgOpacity)) ? Number(options.backgroundOpacity ?? options.bgOpacity) : 1),
  );
  const backgroundOverlay = options.backgroundOverlay ?? options.bgOverlay ?? null;
  const backgroundRadius = Math.max(0, Math.min(80, Number(options.backgroundRadius ?? options.bgRadius ?? 0)));
  const bubbleGap = Math.max(12, Math.min(96, Number(options.bubbleGap ?? 28)));
  const outerPad = Math.max(24, Math.min(140, Number(options.padding ?? 48)));
  const maxCanvasWidth = Math.max(680, Math.min(1600, Number(options.maxWidth ?? LOGICAL_BASE_WIDTH)));

  const rawBubbles =
    Array.isArray(options.bubbles) && options.bubbles.length > 0
      ? options.bubbles.slice(0, MAX_QUOTELY_BUBBLES)
      : [options];

  const bubbles = rawBubbles.map((raw) => normalizeBubbleConfig(raw, options));
  if (bubbles.every((b) => !b.text && !b.photo && !b.quoted && !b.name)) {
    throw new Error("Quotely requires at least message text, a photo, or a quoted reply.");
  }

  const renderer = await getSharedRenderer({ ensureFonts: true, ensureApple: true, emojiFamily: options.emojiFamily, emojiFallbackOrder: options.emojiFallbackOrder, localEmojiDir: options.localEmojiDir });

    // Preload canvas background image + all avatars, bubble bg images, photos & quoted previews concurrently
    const [backgroundImg, assets] = await Promise.all([
      backgroundImageInput ? loadMediaImage(backgroundImageInput) : null,
      Promise.all(
        bubbles.map(async (b) => {
          const [avatarImg, photoImg, quotedImg, bubbleImg] = await Promise.all([
            b.showAvatar ? loadMediaImage(b.avatar) : null,
            loadMediaImage(b.photo),
            b.quoted?.image ? loadMediaImage(b.quoted.image) : null,
            b.bubbleImage ? loadMediaImage(b.bubbleImage) : null,
          ]);
          return { avatarImg, photoImg, quotedImg, bubbleImg };
        }),
      ),
    ]);

    // Scratch measuring context (tiny 16x16 canvas)
    const mCanvas = createCanvas(16, 16);
    const mCtx = mCanvas.getContext("2d");

    // ── Pass 1: Measure every bubble cleanly so widths & heights auto-fit! ──
    const layouts = [];
    let maxRowWidth = 0;
    let totalStackHeight = 0;

    for (let idx = 0; idx < bubbles.length; idx++) {
      const b = bubbles[idx];
      const { avatarImg, photoImg, quotedImg, bubbleImg } = assets[idx];

      const ringExtra = b.avatarRing.enabled ? b.avatarRing.width + b.avatarRing.gap : 0;
      const avatarTotalW = b.showAvatar ? b.avatarSize + ringExtra * 2 : 0;
      const avatarGap = b.showAvatar ? 22 : 0;

      const padX = 28;
      const padTop = 20;
      const padBottom = 18;
      const photoInsetX = 14;
      const photoInsetBottom = 14;
      const maxBubbleW = Math.max(360, maxCanvasWidth - outerPad * 2 - avatarTotalW - avatarGap);
      const maxInnerW = maxBubbleW - padX * 2;

      // 1) Measure Nametag (+ optional subName)
      const nameOpts = {
        fontSize: b.nameFontSize,
        weight: b.nameWeight,
        italic: b.nameItalic,
        primaryFamily: b.nameFont,
      };
      let nameLine = null;
      let subNameLine = null;
      let nameRowW = 0;
      let nameRowH = 0;
      if (b.name) {
        const truncName = await renderer.truncate(mCtx, b.name, maxInnerW * (b.subName ? 0.72 : 1), nameOpts);
        const nm = await renderer.measure(mCtx, truncName, nameOpts);
        nameLine = { text: truncName, width: nm.width, height: Math.ceil(b.nameFontSize * 1.24) };
        nameRowW = nm.width;
        nameRowH = nameLine.height;

        if (b.subName) {
          const subOpts = {
            fontSize: Math.max(20, Math.round(b.nameFontSize * 0.74)),
            weight: 500,
            primaryFamily: b.nameFont,
          };
          const truncSub = await renderer.truncate(mCtx, b.subName, Math.max(80, maxInnerW - nm.width - 24), subOpts);
          const sm = await renderer.measure(mCtx, truncSub, subOpts);
          subNameLine = { text: truncSub, width: sm.width, opts: subOpts };
          nameRowW = nm.width + 24 + sm.width;
        }
      }

      // 2) Measure Quoted Reply Block (optional)
      let quotedLayout = null;
      if (b.quoted) {
        const q = b.quoted;
        const qPadX = 18;
        const qPadY = 14;
        const qThumbW = quotedImg ? q.imageSize : 0;
        const qThumbGap = quotedImg ? 16 : 0;
        const qMaxTextW = Math.max(160, maxInnerW - q.barWidth - qPadX * 2 - qThumbW - qThumbGap);

        let qNameMeasured = null;
        if (q.name) {
          const qnOpts = {
            fontSize: q.nameFontSize,
            weight: q.nameWeight,
            italic: q.nameItalic,
            primaryFamily: q.nameFont,
          };
          const tqn = await renderer.truncate(mCtx, q.name, qMaxTextW, qnOpts);
          const qnm = await renderer.measure(mCtx, tqn, qnOpts);
          qNameMeasured = { text: tqn, width: qnm.width, height: Math.ceil(q.nameFontSize * 1.22), opts: qnOpts };
        }

        const qtOpts = {
          fontSize: q.textFontSize,
          weight: q.textWeight,
          italic: q.textItalic,
          primaryFamily: q.font,
        };
        const qLines = q.text
          ? await wrapUnicodeLines(renderer, mCtx, q.text, qMaxTextW, qtOpts, q.maxLines)
          : [];
        const qLineH = Math.ceil(q.textFontSize * 1.28);
        const qTextBlockH = qLines.length * qLineH;
        const qTextMaxW = Math.max(
          qNameMeasured?.width || 0,
          ...qLines.map((l) => l.width),
          quotedImg ? 140 : 100,
        );
        const qLeftH = (qNameMeasured ? qNameMeasured.height + (qLines.length ? 4 : 0) : 0) + qTextBlockH;
        const qInnerH = Math.max(qLeftH, qThumbW);
        const qBoxH = qInnerH + qPadY * 2;
        const qBoxW = Math.min(maxInnerW, q.barWidth + qPadX * 2 + qTextMaxW + qThumbGap + qThumbW + 8);

        quotedLayout = {
          q,
          quotedImg,
          qPadX,
          qPadY,
          qThumbW,
          qThumbGap,
          qNameMeasured,
          qLines,
          qLineH,
          qtOpts,
          width: qBoxW,
          height: qBoxH,
        };
      }

      // 3) Measure Message Lines
      const msgOpts = {
        fontSize: b.textFontSize,
        weight: b.textWeight,
        italic: b.textItalic,
        primaryFamily: b.font,
      };
      const msgLines = b.text
        ? await wrapUnicodeLines(renderer, mCtx, b.text, maxInnerW, msgOpts, 40)
        : [];
      const msgLineH = Math.ceil(b.textFontSize * 1.28);
      const msgBlankH = Math.ceil(b.textFontSize * 0.62);
      const msgLastLineH = Math.ceil(b.textFontSize * 1.08);
      const msgBlockH = msgLines.reduce((acc, ln, i) => {
        if (ln.isBlank) return acc + msgBlankH;
        return acc + (i === msgLines.length - 1 ? msgLastLineH : msgLineH);
      }, 0);
      const msgMaxW = msgLines.reduce((mx, l) => Math.max(mx, l.width), 0);

      // 4) Measure Timestamp
      let tsLayout = null;
      if (b.timestamp) {
        const tsOpts = {
          fontSize: b.timestampSize,
          weight: b.timestampWeight,
          primaryFamily: b.timestampFont,
        };
        const tsm = await renderer.measure(mCtx, b.timestamp, tsOpts);
        tsLayout = { text: b.timestamp, width: tsm.width, height: Math.ceil(b.timestampSize * 1.22), opts: tsOpts };
      }

      // 5) Compute Auto-Adjusted Bubble Width
      let desiredContentW = Math.max(nameRowW, quotedLayout?.width || 0, msgMaxW, tsLayout?.width || 0);
      if (photoImg) {
        // Keep photo width balanced (~640px max default unless text is wider) so captions stay crisp & readable
        const preferredPhotoW = Math.min(maxInnerW, 640);
        const naturalPhotoTargetW = Math.min(preferredPhotoW, Math.max(420, photoImg.width));
        desiredContentW = Math.max(desiredContentW, naturalPhotoTargetW);
      }
      const bubbleW = Math.max(220, Math.min(maxBubbleW, Math.ceil(desiredContentW + padX * 2)));
      const innerW = bubbleW - padX * 2;

      // 6) Compute Photo Dimensions based on `photoBorder` mode ("none" | "tb" | "full")
      let photoLayout = null;
      if (photoImg) {
        const isEdgeToEdgeX = b.photoBorder === "none" || b.photoBorder === "tb";
        const insetX = isEdgeToEdgeX ? 0 : photoInsetX;
        const drawW = bubbleW - insetX * 2;
        const ratio = photoImg.height / Math.max(1, photoImg.width);
        const drawH = Math.max(140, Math.min(b.photoMaxHeight, Math.round(drawW * ratio)));
        photoLayout = {
          img: photoImg,
          w: drawW,
          h: drawH,
          insetX,
          mode: b.photoBorder,
          isEdgeToEdgeX,
        };
      }

      // 7) Compute Vertical Flow inside Bubble
      let curY = 0;
      const hasTopHeader = Boolean(nameLine || quotedLayout);
      const isBorderlessTopPhoto =
        photoLayout &&
        b.photoPosition === "above" &&
        photoLayout.mode === "none" &&
        !hasTopHeader;

      if (!isBorderlessTopPhoto) {
        curY += photoLayout && b.photoPosition === "above" && !hasTopHeader ? photoInsetBottom : padTop;
      }

      let nameY = null;
      if (nameLine) {
        nameY = curY;
        curY += nameRowH + (quotedLayout || photoLayout || msgLines.length ? 10 : 0);
      }

      let quotedY = null;
      if (quotedLayout) {
        quotedY = curY;
        quotedLayout.finalW = Math.max(quotedLayout.width, innerW);
        curY += quotedLayout.height + (photoLayout || msgLines.length ? 12 : 0);
      }

      let photoY = null;
      let msgY = null;

      if (photoLayout && b.photoPosition === "above") {
        if (photoLayout.mode === "tb" && hasTopHeader) curY += 4;
        photoY = curY;
        curY += photoLayout.h;
        if (msgLines.length > 0) curY += 12;
        else if (tsLayout) curY += 10;
      }

      if (msgLines.length > 0) {
        msgY = curY;
        curY += msgBlockH;
      }

      if (photoLayout && b.photoPosition === "below") {
        if (msgLines.length > 0) curY += 12;
        photoY = curY;
        curY += photoLayout.h;
        if (tsLayout) curY += 10;
      }

      let tsY = null;
      if (tsLayout) {
        if (!photoLayout || b.photoPosition === "above") {
          if (msgLines.length > 0) curY += 6;
        }
        tsY = curY;
        curY += tsLayout.height;
      }

      const photoAtBottomOnly =
        photoLayout &&
        ((b.photoPosition === "below" && !tsLayout) ||
          (b.photoPosition === "above" && msgLines.length === 0 && !tsLayout));
      const isBorderlessBottomPhoto = photoAtBottomOnly && photoLayout.mode === "none";

      if (!isBorderlessBottomPhoto) {
        curY += photoAtBottomOnly ? photoInsetBottom : padBottom;
      }

      const bubbleH = Math.max(b.showAvatar ? avatarTotalW : 92, curY);
      const rowW = avatarTotalW + avatarGap + bubbleW;
      const rowH = Math.max(bubbleH, avatarTotalW);

      maxRowWidth = Math.max(maxRowWidth, rowW);
      totalStackHeight += rowH + (idx > 0 ? bubbleGap : 0);

      layouts.push({
        b,
        avatarImg,
        bubbleImg,
        ringExtra,
        avatarTotalW,
        avatarGap,
        padX,
        bubbleW,
        bubbleH,
        innerW,
        rowW,
        rowH,
        nameOpts,
        nameLine,
        subNameLine,
        nameY,
        quotedLayout,
        quotedY,
        photoLayout,
        photoY,
        msgOpts,
        msgLines,
        msgLineH,
        msgBlankH,
        msgY,
        tsLayout,
        tsY,
      });
    }

    // ── Pass 2: Compute final scaled canvas dimensions with safe RAM pixel cap ──
    const logicalW = Math.ceil(maxRowWidth + outerPad * 2);
    const logicalH = Math.ceil(totalStackHeight + outerPad * 2);

    const scaled = resolveScaledDimensions(logicalW, logicalH, options.quality || "4k", { maxPixels: options.maxPixels });
    const scale = scaled.scale, outW = scaled.width, outH = scaled.height;

    const canvas = createCanvas(outW, outH);
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);

    // Optional canvas background (default: transparent; backgroundImage is cover-cropped to bubble canvas, never raw full size!)
    const bgParsed = parsePaintSpec(background, "transparent");
    const overlayParsed = backgroundOverlay ? parsePaintSpec(backgroundOverlay, "transparent") : { kind: "none" };
    if (bgParsed.kind !== "none" || backgroundImg || overlayParsed.kind !== "none") {
      ctx.save();
      if (backgroundRadius > 0) {
        roundRectPath(ctx, 0, 0, logicalW, logicalH, backgroundRadius);
        ctx.clip();
      }
      if (bgParsed.kind !== "none") {
        ctx.fillStyle = resolveCanvasPaint(ctx, background, { x: 0, y: 0, w: logicalW, h: logicalH }, "transparent");
        ctx.fillRect(0, 0, logicalW, logicalH);
      }
      if (backgroundImg) {
        drawFittedImage(ctx, backgroundImg, 0, 0, logicalW, logicalH, {
          fit: backgroundFit,
          position: backgroundPosition,
          blur: backgroundBlur,
          opacity: backgroundOpacity,
        });
      }
      if (overlayParsed.kind !== "none") {
        ctx.fillStyle = resolveCanvasPaint(ctx, backgroundOverlay, { x: 0, y: 0, w: logicalW, h: logicalH }, "transparent");
        ctx.fillRect(0, 0, logicalW, logicalH);
      }
      ctx.restore();
    }

    // ── Pass 3: Render every bubble ──
    let rowTopY = outerPad;

    for (const L of layouts) {
      const { b } = L;
      const isRight = b.side === "right";
      const rowStartX = isRight ? logicalW - outerPad - L.rowW : outerPad;

      const avatarBoxX = isRight ? rowStartX + L.bubbleW + L.avatarGap : rowStartX;
      const bx = isRight ? rowStartX : rowStartX + L.avatarTotalW + L.avatarGap;
      const by = rowTopY;

      // 1) Draw Avatar + Optional Ring (solid / gradient / rainbow)
      if (b.showAvatar) {
        const avOffsetY =
          b.avatarAlign === "bottom"
            ? L.rowH - L.avatarTotalW
            : b.avatarAlign === "center"
              ? (L.rowH - L.avatarTotalW) / 2
              : 4;
        const acx = avatarBoxX + L.avatarTotalW / 2;
        const acy = by + avOffsetY + L.avatarTotalW / 2;
        const avR = b.avatarSize / 2;

        if (b.avatarRing.enabled) {
          const ringR = avR + b.avatarRing.gap + b.avatarRing.width / 2;
          ctx.save();
          if (b.shadow.enabled) {
            ctx.shadowColor = b.shadow.color;
            ctx.shadowBlur = Math.round(b.shadow.blur * 0.55);
            ctx.shadowOffsetX = b.shadow.offsetX;
            ctx.shadowOffsetY = Math.round(b.shadow.offsetY * 0.55);
          }
          ctx.beginPath();
          ctx.arc(acx, acy, ringR, 0, Math.PI * 2);
          ctx.strokeStyle = resolveCanvasPaint(
            ctx,
            b.avatarRing.color,
            { x: acx - ringR, y: acy - ringR, w: ringR * 2, h: ringR * 2 },
            "#ff0080",
          );
          ctx.lineWidth = b.avatarRing.width;
          ctx.stroke();
          ctx.restore();
        }

        ctx.save();
        if (b.shadow.enabled && !b.avatarRing.enabled) {
          ctx.shadowColor = b.shadow.color;
          ctx.shadowBlur = Math.round(b.shadow.blur * 0.6);
          ctx.shadowOffsetX = b.shadow.offsetX;
          ctx.shadowOffsetY = Math.round(b.shadow.offsetY * 0.6);
        }
        ctx.beginPath();
        ctx.arc(acx, acy, avR, 0, Math.PI * 2);
        ctx.fillStyle = resolveCanvasPaint(
          ctx,
          b.avatarFallbackColor,
          { x: acx - avR, y: acy - avR, w: avR * 2, h: avR * 2 },
          "#3b82f6",
        );
        ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        ctx.arc(acx, acy, avR, 0, Math.PI * 2);
        ctx.clip();
        if (L.avatarImg) {
          drawCover(ctx, L.avatarImg, acx - avR, acy - avR, avR * 2, avR * 2);
        } else if (b.avatarType === "group" || b.avatarType === "channel") {
          drawDefaultGroupAvatar(ctx, acx - avR, acy - avR, avR * 2, avR * 2, { background: b.avatarFallbackColor });
        } else {
          drawDefaultPersonAvatar(ctx, acx - avR, acy - avR, avR * 2, avR * 2, { background: b.avatarFallbackColor });
        }
        ctx.restore();
      }

      // 2) Draw Bubble Body + Optional Shadow
      ctx.save();
      if (b.shadow.enabled) {
        ctx.shadowColor = b.shadow.color;
        ctx.shadowBlur = b.shadow.blur;
        ctx.shadowOffsetX = b.shadow.offsetX;
        ctx.shadowOffsetY = b.shadow.offsetY;
      }
      roundRectPath(ctx, bx, by, L.bubbleW, L.bubbleH, b.bubbleRadius);
      ctx.fillStyle = resolveCanvasPaint(
        ctx,
        b.bubbleColor,
        { x: bx, y: by, w: L.bubbleW, h: L.bubbleH },
        "#ffffff",
      );
      ctx.fill();
      ctx.restore();

      // Clip interior elements cleanly to the rounded bubble (so borderless, tb photos & bubble bg images respect bubble corners!)
      ctx.save();
      roundRectPath(ctx, bx, by, L.bubbleW, L.bubbleH, b.bubbleRadius);
      ctx.clip();

      if (L.bubbleImg) {
        drawFittedImage(ctx, L.bubbleImg, bx, by, L.bubbleW, L.bubbleH, {
          fit: b.bubbleImageFit,
          position: b.bubbleImagePosition,
          blur: b.bubbleImageBlur,
          opacity: b.bubbleImageOpacity,
        });
        if (b.bubbleImageOverlay && parsePaintSpec(b.bubbleImageOverlay, "transparent").kind !== "none") {
          ctx.fillStyle = resolveCanvasPaint(
            ctx,
            b.bubbleImageOverlay,
            { x: bx, y: by, w: L.bubbleW, h: L.bubbleH },
            "transparent",
          );
          ctx.fillRect(bx, by, L.bubbleW, L.bubbleH);
        }
      }

      // 3) Draw Nametag / Number
      if (L.nameLine && L.nameY !== null) {
        const nx = bx + L.padX;
        const ny = by + L.nameY;
        const nameFill = resolveCanvasPaint(
          ctx,
          b.nameColor,
          { x: nx, y: ny, w: Math.max(40, L.nameLine.width), h: L.nameLine.height },
          "#ea580c",
        );
        await renderer.drawText(ctx, L.nameLine.text, {
          ...L.nameOpts,
          x: nx,
          y: ny,
          fillStyle: nameFill,
          align: "left",
          baseline: "top",
          ellipsis: false,
        });

        if (L.subNameLine) {
          const sx = bx + L.bubbleW - L.padX;
          await renderer.drawText(ctx, L.subNameLine.text, {
            ...L.subNameLine.opts,
            x: sx,
            y: ny + Math.round((L.nameLine.height - L.subNameLine.opts.fontSize * 1.15) / 2),
            fillStyle: b.bubbleDark ? "rgba(203,213,225,0.75)" : "rgba(100,116,139,0.82)",
            align: "right",
            baseline: "top",
            ellipsis: false,
          });
        }
      }

      // 4) Draw Quoted Reply Section (accent bar + quoted nametag + quoted message + quoted image preview)
      if (L.quotedLayout && L.quotedY !== null) {
        const ql = L.quotedLayout;
        const q = ql.q;
        const qx = bx + L.padX;
        const qy = by + L.quotedY;
        const qw = ql.finalW;
        const qh = ql.height;

        ctx.save();
        roundRectPath(ctx, qx, qy, qw, qh, q.radius);
        ctx.fillStyle = resolveCanvasPaint(ctx, q.backgroundColor, { x: qx, y: qy, w: qw, h: qh }, "rgba(0,0,0,0.06)");
        ctx.fill();
        ctx.clip();

        // Left accent bar
        ctx.fillStyle = resolveCanvasPaint(ctx, q.barColor, { x: qx, y: qy, w: q.barWidth, h: qh }, "#ea580c");
        ctx.fillRect(qx, qy, q.barWidth, qh);

        // Quoted text column
        const qtx = qx + q.barWidth + ql.qPadX;
        let qty = qy + ql.qPadY;
        if (ql.qNameMeasured) {
          const qnFill = resolveCanvasPaint(
            ctx,
            q.nameColor,
            { x: qtx, y: qty, w: Math.max(40, ql.qNameMeasured.width), h: ql.qNameMeasured.height },
            "#ea580c",
          );
          await renderer.drawText(ctx, ql.qNameMeasured.text, {
            ...ql.qNameMeasured.opts,
            x: qtx,
            y: qty,
            fillStyle: qnFill,
            align: "left",
            baseline: "top",
            ellipsis: false,
          });
          qty += ql.qNameMeasured.height + 4;
        }
        for (const qLine of ql.qLines) {
          const qtFill = resolveCanvasPaint(
            ctx,
            q.textColor,
            { x: qtx, y: qty, w: Math.max(40, qLine.width), h: ql.qLineH },
            "#374151",
          );
          await renderer.drawText(ctx, qLine.text, {
            ...ql.qtOpts,
            x: qtx,
            y: qty,
            fillStyle: qtFill,
            align: "left",
            baseline: "top",
            ellipsis: false,
          });
          qty += ql.qLineH;
        }

        // Quoted Image Preview Thumbnail (right-aligned inside quoted box)
        if (ql.quotedImg) {
          const tx = qx + qw - ql.qPadX - ql.qThumbW;
          const ty = qy + (qh - ql.qThumbW) / 2;
          ctx.save();
          roundRectPath(ctx, tx, ty, ql.qThumbW, ql.qThumbW, Math.min(14, q.radius * 0.7));
          ctx.clip();
          drawCover(ctx, ql.quotedImg, tx, ty, ql.qThumbW, ql.qThumbW);
          ctx.restore();
        }

        ctx.restore();
      }

      // 5) Draw Photo Attachment ("none" borderless | "full" padded+framed | "tb" top/bottom border only, no side border)
      if (L.photoLayout && L.photoY !== null) {
        const pl = L.photoLayout;
        const px = bx + pl.insetX;
        const py = by + L.photoY;

        ctx.save();
        if (pl.mode === "full") {
          roundRectPath(ctx, px, py, pl.w, pl.h, b.photoRadius);
          ctx.clip();
          drawCover(ctx, pl.img, px, py, pl.w, pl.h);
          ctx.restore();

          if (b.photoBorderWidth > 0 && parsePaintSpec(b.photoBorderColor, "transparent").kind !== "none") {
            ctx.save();
            roundRectPath(ctx, px, py, pl.w, pl.h, b.photoRadius);
            ctx.strokeStyle = resolveCanvasPaint(
              ctx,
              b.photoBorderColor,
              { x: px, y: py, w: pl.w, h: pl.h },
              "rgba(0,0,0,0.12)",
            );
            ctx.lineWidth = b.photoBorderWidth;
            ctx.stroke();
            ctx.restore();
          }
        } else {
          // Both "none" (borderless) and "tb" (top & bottom border only, zero side border) fill full bubble width
          ctx.beginPath();
          ctx.rect(px, py, pl.w, pl.h);
          ctx.clip();
          drawCover(ctx, pl.img, px, py, pl.w, pl.h);
          ctx.restore();

          if (pl.mode === "tb" && b.photoBorderWidth > 0 && parsePaintSpec(b.photoBorderColor, "transparent").kind !== "none") {
            const bwBar = b.photoBorderWidth;
            ctx.save();
            ctx.fillStyle = resolveCanvasPaint(ctx, b.photoBorderColor, { x: px, y: py, w: pl.w, h: bwBar }, "#94a3b8");
            ctx.fillRect(px, py, pl.w, bwBar);
            ctx.fillStyle = resolveCanvasPaint(
              ctx,
              b.photoBorderColor,
              { x: px, y: py + pl.h - bwBar, w: pl.w, h: bwBar },
              "#94a3b8",
            );
            ctx.fillRect(px, py + pl.h - bwBar, pl.w, bwBar);
            ctx.restore();
          }
        }
      }

      // 6) Draw Message Text Lines (with full gradient & Apple Emoji support)
      if (L.msgLines.length > 0 && L.msgY !== null) {
        const mx = bx + L.padX;
        let my = by + L.msgY;
        for (const line of L.msgLines) {
          if (line.isBlank) {
            my += L.msgBlankH;
            continue;
          }
          if (line.text) {
            const mFill = resolveCanvasPaint(
              ctx,
              b.textColor,
              { x: mx, y: my, w: Math.max(40, line.width), h: L.msgLineH },
              "#111827",
            );
            await renderer.drawText(ctx, line.text, {
              ...L.msgOpts,
              x: mx,
              y: my,
              fillStyle: mFill,
              align: "left",
              baseline: "top",
              ellipsis: false,
            });
          }
          my += L.msgLineH;
        }
      }

      // 7) Draw Timestamp (optional)
      if (L.tsLayout && L.tsY !== null) {
        const tsAlign = b.timestampAlign;
        const tsX = tsAlign === "left" ? bx + L.padX : bx + L.bubbleW - L.padX;
        const tsY = by + L.tsY;
        const tsBoxX = tsAlign === "left" ? tsX : tsX - L.tsLayout.width;
        const tsFill = resolveCanvasPaint(
          ctx,
          b.timestampColor,
          { x: tsBoxX, y: tsY, w: Math.max(20, L.tsLayout.width), h: L.tsLayout.height },
          "#6b7280",
        );
        await renderer.drawText(ctx, L.tsLayout.text, {
          ...L.tsLayout.opts,
          x: tsX,
          y: tsY,
          fillStyle: tsFill,
          align: tsAlign,
          baseline: "top",
          ellipsis: false,
        });
      }

      ctx.restore(); // End bubble interior clip

      // Optional Bubble Outer Border
      if (b.bubbleBorderWidth > 0 && b.bubbleBorderColor) {
        ctx.save();
        roundRectPath(ctx, bx, by, L.bubbleW, L.bubbleH, b.bubbleRadius);
        ctx.strokeStyle = resolveCanvasPaint(
          ctx,
          b.bubbleBorderColor,
          { x: bx, y: by, w: L.bubbleW, h: L.bubbleH },
          "#cbd5e1",
        );
        ctx.lineWidth = b.bubbleBorderWidth;
        ctx.stroke();
        ctx.restore();
      }

      rowTopY += L.rowH + bubbleGap;
    }

    await drawWatermark(ctx, renderer, logicalW, logicalH, options.watermark, { defaultEnabled: false });
    return canvas;
}

/* ───────────────────── Shared CLI Flag & Multi-Bubble Parser ───────────────────── */

function parseInlineBubbleMeta(segment) {
  const m = String(segment || "").trim().match(/^\[([^\]]+)\]\s*([\s\S]*)$/);
  if (!m) return { overrides: {}, text: String(segment || "").trim() };
  const overrides = {};
  for (const pair of m[1].split(";")) {
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const k = pair.slice(0, eq).trim().toLowerCase();
    const v = pair.slice(eq + 1).trim();
    if (!v) continue;
    if (k === "name" || k === "nametag") overrides.name = v;
    else if (k === "sub" || k === "subname") overrides.subName = v;
    else if (k === "color" || k === "bubble" || k === "bubblecolor") {
      if (/^https?:\/\//i.test(v)) overrides.bubbleImage = v;
      else overrides.bubbleColor = v;
    }
    else if (k === "bubbleimg" || k === "bubbleimage" || k === "bubblebg") overrides.bubbleImage = v;
    else if (k === "namecolor" || k === "nc") overrides.nameColor = v;
    else if (k === "textcolor" || k === "msgcolor" || k === "tc") overrides.textColor = v;
    else if (k === "font" || k === "msgfont") overrides.font = v;
    else if (k === "namefont" || k === "nf") overrides.nameFont = v;
    else if (k === "namesize" || k === "ns") overrides.nameFontSize = Number(v);
    else if (k === "textsize" || k === "size" || k === "ts") overrides.textFontSize = Number(v);
    else if (k === "time" || k === "timestamp") overrides.timestamp = v;
    else if (k === "timecolor") overrides.timestampColor = v;
    else if (k === "ring") overrides.avatarRing = v === "false" || v === "off" ? false : true;
    else if (k === "ringcolor") { overrides.avatarRing = true; overrides.avatarRingColor = v; }
    else if (k === "side") overrides.side = v.toLowerCase() === "right" ? "right" : "left";
    else if (k === "avatar" && (v === "false" || v === "off" || v === "none")) overrides.showAvatar = false;
    else if (k === "photoborder" || k === "pb") overrides.photoBorder = v;
    else if (k === "qname") overrides.quoted = { ...(overrides.quoted || {}), name: v };
    else if (k === "qtext") overrides.quoted = { ...(overrides.quoted || {}), text: v };
    else if (k === "qbar") overrides.quoted = { ...(overrides.quoted || {}), barColor: v };
  }
  return { overrides, text: m[2].trim() };
}

/**
 * Shared command-line argument parser for `/quotely` (used by both WA & TG plugins).
 * Supports key=value flags (`--bubble=#111827`, `--namecolor=rainbow`, `--photoborder=tb`),
 * boolean flags (`--dark`, `--ring`, `--noshadow`, `--4k`, `--8k`, `--png`, `--img`),
 * and multi-bubble `||` separation (up to 10 bubbles).
 */
export function parseQuotelyCommandArgs(rawInput = "") {
  const opts = {
    quality: "4k",
    outputMode: "sticker", // "sticker" | "image" | "png"
    quoted: null,
  };

  let str = String(rawInput || "");

  // Extract flags while strictly preserving newlines (\n) in multiline messages!
  const kvQuotedRe = /(^|[ \t\n])--([a-z0-9_-]+)=(?:"([^"]*)"|'([^']*)')(?=[ \t\n]|$)/gi;
  const kvPlainRe = /(^|[ \t\n])--([a-z0-9_-]+)=([^\s]+)(?=[ \t\n]|$)/gi;
  const boolRe = /(^|[ \t\n])--(720p?|1080p?|1440p?|2160p?|4320p?|2k|4k|8k|dark|light|wa|tg|sticker|img|image|photo|png|doc|ring|noring|noavatar|noname|shadow|noshadow|time|notime)(?=[ \t\n]|$)/gi;

  const applyKV = (keyRaw, val) => {
    const k = keyRaw.toLowerCase();
    const v = String(val ?? "").trim();
    if (!v) return;
    if (k === "quality" || k === "q") opts.quality = v;
    else if (k === "bg" || k === "background") {
      if (/^https?:\/\//i.test(v)) opts.backgroundImage = v;
      else opts.background = v;
    }
    else if (k === "bgimg" || k === "bgimage" || k === "backgroundimage" || k === "backgroundimg") opts.backgroundImage = v;
    else if (k === "bgfit" || k === "backgroundfit") opts.backgroundFit = v;
    else if (k === "bgpos" || k === "bgposition" || k === "backgroundposition") opts.backgroundPosition = v;
    else if (k === "bgblur" || k === "backgroundblur") opts.backgroundBlur = Number(v);
    else if (k === "bgopacity" || k === "backgroundopacity") opts.backgroundOpacity = Number(v);
    else if (k === "bgoverlay" || k === "backgroundoverlay") opts.backgroundOverlay = v;
    else if (k === "bgradius" || k === "backgroundradius") opts.backgroundRadius = Number(v);
    else if (k === "bubbleimg" || k === "bubbleimage" || k === "bubblebg") opts.bubbleImage = v;
    else if (k === "bubble" || k === "bubblecolor" || k === "bc") {
      if (/^https?:\/\//i.test(v)) opts.bubbleImage = v;
      else opts.bubbleColor = v;
    }
    else if (k === "bubbleborder") opts.bubbleBorderColor = v;
    else if (k === "radius") opts.bubbleRadius = Number(v);
    else if (k === "side") opts.side = v;
    else if (k === "ringcolor" || k === "rc") { opts.avatarRing = true; opts.avatarRingColor = v; }
    else if (k === "ringwidth" || k === "rw") { opts.avatarRing = true; opts.avatarRingWidth = Number(v); }
    else if (k === "ringgap") { opts.avatarRing = true; opts.avatarRingGap = Number(v); }
    else if (k === "avatarsize") opts.avatarSize = Number(v);
    else if (k === "name" || k === "nametag" || k === "number") opts.name = v;
    else if (k === "subname" || k === "tag") opts.subName = v;
    else if (k === "namecolor" || k === "nc") opts.nameColor = v;
    else if (k === "namefont" || k === "nf") opts.nameFont = v;
    else if (k === "namesize" || k === "ns") opts.nameFontSize = Number(v);
    else if (k === "textcolor" || k === "msgcolor" || k === "tc") opts.textColor = v;
    else if (k === "font" || k === "msgfont") opts.font = v;
    else if (k === "textsize" || k === "msgsize" || k === "fontsize") opts.textFontSize = Number(v);
    else if (k === "time" || k === "timestamp") opts.timestamp = v;
    else if (k === "timecolor") opts.timestampColor = v;
    else if (k === "timesize") opts.timestampSize = Number(v);
    else if (k === "timefont") opts.timestampFont = v;
    else if (k === "photoborder" || k === "pb") opts.photoBorder = v;
    else if (k === "photobordercolor" || k === "pbc") opts.photoBorderColor = v;
    else if (k === "photoborderwidth" || k === "pbw") opts.photoBorderWidth = Number(v);
    else if (k === "photopos") opts.photoPosition = v;
    else if (k === "shadowcolor" || k === "sc") { opts.shadow = true; opts.shadowColor = v; }
    else if (k === "shadowblur") { opts.shadow = true; opts.shadowBlur = Number(v); }
    else if (k === "qname") opts.quoted = { ...(opts.quoted || {}), name: v };
    else if (k === "qtext") opts.quoted = { ...(opts.quoted || {}), text: v };
    else if (k === "qnamecolor") opts.quoted = { ...(opts.quoted || {}), nameColor: v };
    else if (k === "qnamefont") opts.quoted = { ...(opts.quoted || {}), nameFont: v };
    else if (k === "qnamesize") opts.quoted = { ...(opts.quoted || {}), nameFontSize: Number(v) };
    else if (k === "qtextcolor") opts.quoted = { ...(opts.quoted || {}), textColor: v };
    else if (k === "qfont") opts.quoted = { ...(opts.quoted || {}), font: v };
    else if (k === "qtextsize") opts.quoted = { ...(opts.quoted || {}), textFontSize: Number(v) };
    else if (k === "qbar" || k === "qbarcolor") opts.quoted = { ...(opts.quoted || {}), barColor: v };
    else if (k === "qbg") opts.quoted = { ...(opts.quoted || {}), backgroundColor: v };
  };

  str = str.replace(kvQuotedRe, (_m, lead, k, v1, v2) => {
    applyKV(k, v1 !== undefined ? v1 : v2);
    return lead === "\n" ? "\n" : "";
  });
  str = str.replace(kvPlainRe, (_m, lead, k, v) => {
    applyKV(k, v);
    return lead === "\n" ? "\n" : "";
  });
  str = str.replace(boolRe, (_m, lead, flagRaw) => {
    const f = flagRaw.toLowerCase();
    if (/^(?:720p?|1080p?|1440p?|2160p?|4320p?|2k|4k|8k)$/.test(f)) opts.quality = f;
    else if (f === "dark") { opts.bubbleColor = "#1f2937"; opts.textColor = "#f8fafc"; opts.nameColor = opts.nameColor || "#fb923c"; }
    else if (f === "light") { opts.bubbleColor = "#ffffff"; opts.textColor = "#111827"; }
    else if (f === "wa") { opts.bubbleColor = "#202c33"; opts.textColor = "#e9edef"; opts.nameColor = opts.nameColor || "#34d399"; }
    else if (f === "tg") { opts.bubbleColor = "#182533"; opts.textColor = "#f5f5f5"; opts.nameColor = opts.nameColor || "#60a5fa"; }
    else if (f === "sticker") opts.outputMode = "sticker";
    else if (f === "img" || f === "image" || f === "photo") opts.outputMode = "image";
    else if (f === "png" || f === "doc") opts.outputMode = "png";
    else if (f === "ring") opts.avatarRing = true;
    else if (f === "noring") opts.avatarRing = false;
    else if (f === "noavatar") opts.showAvatar = false;
    else if (f === "noname") opts.showName = false;
    else if (f === "shadow") opts.shadow = true;
    else if (f === "noshadow") opts.shadow = false;
    else if (f === "time") opts.timestamp = true;
    else if (f === "notime") opts.timestamp = false;
    return lead === "\n" ? "\n" : "";
  });

  const cleanText = str
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  const segments = cleanText
    ? cleanText.split(/\s*\|\|\s*/).map(parseInlineBubbleMeta).filter((s) => s.text || Object.keys(s.overrides).length > 0)
    : [];

  return { options: opts, segments, cleanText };
}


export const quotely = createGenerator({
  name: "quotely",
  aliases: ["qc", "quote"],
  category: "chat",
  description: "Self-hosted customizable chat quote generator (1–10 bubbles, gradients, rainbow rings, cropped bg images, photo borders, quoted previews).",
  defaultVersion: "1",
  versionsMap: { "1": renderQuotelyV1 },
  defaults: { quality: "4k", background: "transparent", watermark: false },
  schema: {
    name: { type: "string" }, subName: { type: "string" }, text: { type: "string" }, side: { enum: ["left", "right"] },
    avatar: {}, avatarType: { enum: ["person", "group", "channel"] }, showAvatar: { type: "boolean" },
    avatarSize: { type: "number", min: 48, max: 200 }, avatarRing: {}, avatarRingColor: {},
    bubbleColor: {}, bubbleImage: {}, bubbleBorderColor: {}, bubbleRadius: { type: "number", min: 8, max: 72 },
    nameColor: {}, nameFont: { type: "string" }, nameFontSize: { type: "number", min: 16, max: 96 },
    textColor: {}, font: { type: "string" }, textFontSize: { type: "number", min: 16, max: 96 },
    timestamp: {}, timestampColor: {}, timestampSize: { type: "number", min: 12, max: 64 }, timestampFont: { type: "string" },
    photo: {}, photoBorder: { enum: ["none", "full", "tb", "vertical"] }, photoBorderColor: {}, photoBorderWidth: { type: "number", min: 0, max: 24 },
    photoPosition: { enum: ["above", "below"] }, quoted: {}, shadow: {}, shadowColor: {},
    backgroundImage: {}, backgroundFit: { enum: ["cover", "contain", "stretch"] }, backgroundPosition: { enum: ["center", "top", "bottom", "left", "right"] },
    backgroundBlur: { type: "number", min: 0, max: 48 }, backgroundOpacity: { type: "number", min: 0, max: 1 }, backgroundOverlay: {}, backgroundRadius: { type: "number", min: 0, max: 120 },
    bubbles: {},
  },
  validate(opts) {
    const hasBubbles = Array.isArray(opts.bubbles) && opts.bubbles.length > 0;
    if (!hasBubbles && !opts.text && !opts.message && !opts.photo && !opts.image && !opts.quoted && !opts.name) {
      return [{ field: "text", message: "Provide message text, photo, quoted reply, or bubbles[]." }];
    }
    return [];
  },
});
export const generateQuotely = quotely;
