import type { Canvas, Image, SKRSContext2D } from "@napi-rs/canvas";

export type QualityPreset = "360p" | "480p" | "720p" | "1080p" | "2k" | "4k" | "8k" | "360" | "480" | "720" | "1080" | "1440" | "2160" | "4320";
export type OutputFormat = "png" | "jpg" | "jpeg" | "webp";
export type EmojiFamily = "apple" | "twemoji" | "openmoji" | "noto" | "local" | "off";
export type AvatarFallbackType = "person" | "group" | "channel";
export type MediaInput = string | Buffer | Uint8Array | Image | Canvas | null | undefined;
export type PaintSpec =
  | string
  | string[]
  | { type?: "linear" | "radial"; angle?: number; colors: string[]; stops?: number[] }
  | { color: string };
export type WatermarkPosition = "bottom-right" | "bottom-left" | "bottom-center" | "top-right" | "top-left" | "top-center";

export interface WatermarkOptions {
  enabled?: boolean; text?: string; position?: WatermarkPosition;
  offsetX?: number; offsetY?: number; marginX?: number; marginY?: number;
  opacity?: number; font?: string; fontSize?: number; weight?: number; italic?: boolean; color?: PaintSpec; shadow?: boolean;
}
export interface CustomFontEntry { family: string; source: string | Buffer | Uint8Array; }
export interface FileOutputResult { buffer: Buffer; path: string; format: "png" | "jpg" | "webp"; width: number; height: number; bytes: number; }
export interface CommonOptions {
  version?: number | string; templateVersion?: number | string; quality?: QualityPreset; format?: OutputFormat; encodeQuality?: number;
  matteColor?: PaintSpec; output?: string | null; watermark?: boolean | string | WatermarkOptions;
  emojiFamily?: EmojiFamily; emojiFallbackOrder?: EmojiFamily[]; localEmojiDir?: string | null;
  customFonts?: CustomFontEntry[]; font?: string; background?: PaintSpec | MediaInput; maxPixels?: number;
}
export interface GeneratorBuilder<TOptions extends CommonOptions> extends PromiseLike<Buffer | FileOutputResult> {
  options(opts: Partial<TOptions>): this;
  customFont(family: string, source: string | Buffer | Uint8Array): this;
  format(fmt: OutputFormat, extra?: { quality?: number; matteColor?: PaintSpec }): this;
  quality(q: QualityPreset): this;
  version(v: number | string): this;
  emojiFamily(fam: EmojiFamily): this;
  watermark(wm: boolean | string | WatermarkOptions): this;
  background(bg: PaintSpec | MediaInput): this;
  toOptions(): Partial<TOptions>;
  toBuffer(overrideFormat?: OutputFormat): Promise<Buffer>;
  toFile(filePath: string, overrideFormat?: OutputFormat): Promise<FileOutputResult>;
  [key: string]: any;
}
export interface GeneratorMeta {
  readonly name: string; readonly aliases: readonly string[]; readonly category: "cards" | "logos" | "chat" | "fun";
  readonly description: string; readonly versions: readonly string[]; readonly defaultVersion: string;
  readonly schema: Readonly<Record<string, any>>; readonly defaults: Readonly<Record<string, any>>;
}
export interface GeneratorFunction<TOptions extends CommonOptions> {
  (): GeneratorBuilder<TOptions>;
  (options: TOptions & { output: string }): Promise<FileOutputResult>;
  (options: TOptions): Promise<Buffer>;
  builder(initial?: Partial<TOptions>): GeneratorBuilder<TOptions>;
  meta: GeneratorMeta;
}
export interface LoggerLike {
  error(msg: string, opts?: { label?: string }): void; warn(msg: string, opts?: { label?: string }): void;
  info(msg: string, opts?: { label?: string }): void; success?(msg: string, opts?: { label?: string }): void;
  debug?(msg: string, opts?: { label?: string }): void; setLevel?(level: "silent" | "error" | "warn" | "info" | "debug"): void;
}
export interface GlobalConfigOptions {
  cacheDir?: string; fontsDir?: string; emojiCacheDir?: string; localEmojiDir?: string | null;
  defaultQuality?: QualityPreset; defaultFormat?: OutputFormat; defaultEncodeQuality?: number;
  defaultEmojiFamily?: EmojiFamily; emojiFallbackOrder?: EmojiFamily[];
  maxPixels?: number; maxRemoteImageBytes?: number; allowLocalFiles?: boolean;
  watermark?: boolean | string | WatermarkOptions;
  logLevel?: "silent" | "error" | "warn" | "info" | "debug";
  logger?: LoggerLike | "silent" | "error" | "warn" | "info" | "debug";
  runTask?: <T>(meta: { name: string; quality?: string }, fn: () => Promise<T>) => Promise<T>;
  onEmojiAlert?: ((subject: string, html: string) => Promise<void> | void) | null;
  onlineCheckHost?: string;
  onlineCheckTimeoutMs?: number;
  onlineCheck?: ((opts: { host: string; timeoutMs: number }) => Promise<boolean> | boolean) | null;
  enableUnifontFallback?: boolean;
  issueReportUrl?: string | null;
  issueReportHeaders?: Record<string, string> | null;
  issueReportTimeoutMs?: number;
  onMissingGlyph?: ((report: MissingGlyphReport) => Promise<void> | void) | null;
}

export function configure(options?: GlobalConfigOptions): any;
export function getConfig(): any;
export function getLogger(): LoggerLike;
export function createConsoleLogger(options?: { level?: string; color?: boolean; prefix?: string }): LoggerLike;
export function registerCustomFont(source: string | Buffer | Uint8Array, family: string): Promise<boolean>;
export function getSharedRenderer(options?: { ensureFonts?: boolean; ensureApple?: boolean; emojiFamily?: EmojiFamily; emojiFallbackOrder?: EmojiFamily[]; localEmojiDir?: string }): Promise<UnicodeRenderer>;
export function getSharedEmojiRenderer(options?: { emojiFamily?: EmojiFamily; emojiFallbackOrder?: EmojiFamily[]; localEmojiDir?: string }): any;
export function drawDefaultPersonAvatar(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, opts?: { background?: PaintSpec; silhouetteColor?: PaintSpec; clipCircle?: boolean }): void;
export function drawDefaultGroupAvatar(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, opts?: { background?: PaintSpec; silhouetteColor?: PaintSpec; sideColor?: PaintSpec; clipCircle?: boolean }): void;
export function createDefaultAvatarCanvas(size?: number, opts?: { type?: AvatarFallbackType; background?: PaintSpec; silhouetteColor?: PaintSpec }): Canvas;

export class UnicodeRenderer {
  constructor(options?: any);
  segment(text: string): string[];
  measure(ctx: SKRSContext2D, text: string, options?: any): Promise<{ width: number; ascent: number; descent: number; runs: any[] }>;
  truncate(ctx: SKRSContext2D, text: string, maxWidth: number, options?: any): Promise<string>;
  drawText(ctx: SKRSContext2D, text: string, options?: any): Promise<any>;
  inspect(text: string, requested?: any): any[];
}
export class CanvasValidationError extends Error { generator: string; errors: Array<{ field: string; message: string }>; }

export const connected: GeneratorFunction<CommonOptions & {
  title?: string; bodyText?: string; bgText?: string; themeColor?: PaintSpec;
  titleColor?: PaintSpec; TitleColor?: PaintSpec;
  bodyTextColor?: PaintSpec; BodyTextColor?: PaintSpec;
  bgTextColor?: PaintSpec; bgTextOpacity?: number;
  backgroundBlur?: number; backgroundBrightness?: number; backgroundOpacity?: number; backgroundOverlayOpacity?: number;
  backgroundShadow?: boolean | { enabled?: boolean; color?: PaintSpec; opacity?: number; blur?: number; offsetX?: number; offsetY?: number };
  shadowColor?: PaintSpec; shadowOpacity?: number; shadowBlur?: number; shadowOffsetX?: number; shadowOffsetY?: number;
  outlineColor?: PaintSpec; outlineOpacity?: number; outlineBlur?: number; outlineWidth?: number;
  titleOutlineColor?: PaintSpec; titleOutlineOpacity?: number; titleOutlineBlur?: number;
  bodyOutlineColor?: PaintSpec; bodyOutlineOpacity?: number; bodyOutlineBlur?: number;
  textShadow?: boolean | { enabled?: boolean; color?: PaintSpec; opacity?: number; blur?: number; offsetX?: number; offsetY?: number };
  textShadowColor?: PaintSpec; textShadowOpacity?: number; textShadowBlur?: number;
  titleShadow?: boolean | { enabled?: boolean; color?: PaintSpec; opacity?: number; blur?: number; offsetX?: number; offsetY?: number };
  titleShadowColor?: PaintSpec; titleShadowOpacity?: number; titleShadowBlur?: number;
  bodyShadow?: boolean | { enabled?: boolean; color?: PaintSpec; opacity?: number; blur?: number; offsetX?: number; offsetY?: number };
  bodyShadowColor?: PaintSpec; bodyShadowOpacity?: number; bodyShadowBlur?: number;
  makeStrips?: boolean; character?: MediaInput | false;
}>;
export interface BotCardPill {
  title: string;
  icon?: MediaInput;
}

export const botCard: GeneratorFunction<CommonOptions & {
  botName?: string; botNameFont?: string; botNameColor?: PaintSpec;
  subtitle?: string; subtitleFont?: string; subtitleColor?: PaintSpec; subtitleOpacity?: number;
  version?: string; botVersion?: string; modeLabel?: string;
  headline?: string; headlineFont?: string; headlineColor?: PaintSpec;
  pills?: BotCardPill[]; pillsFont?: string; pillsColor?: PaintSpec; pillsOpacity?: number;
  avatar?: MediaInput; avatarType?: AvatarFallbackType; bg?: MediaInput;
}>;
export const greeting: GeneratorFunction<CommonOptions & {
  greetingText?: string; greetingFont?: string; greetingColor?: PaintSpec;
  gcName?: string; gcNameFont?: string; gcNameColor?: PaintSpec;
  memberName?: string; memberNameFont?: string; memberNameColor?: PaintSpec;
  memberNameShadow?: boolean | { enabled?: boolean; color?: PaintSpec; opacity?: number; blur?: number; offsetX?: number; offsetY?: number };
  memberNameShadowColor?: PaintSpec; memberNameShadowOpacity?: number; memberNameShadowBlur?: number;
  memberAvatarRing?: boolean | { enabled?: boolean; color?: PaintSpec; width?: number; gap?: number };
  memberAvatarRingColor?: PaintSpec; memberAvatarRingWidth?: number;
  memberCount?: string | number; memberCountFont?: string; memberCountColor?: PaintSpec;
  themeColor?: PaintSpec;
  platform?: "WA" | "TG" | "none" | "" | false;
  gcAvatar?: MediaInput; userAvatar?: MediaInput;
  backgroundBlur?: number;
}>;
export const levelUp: GeneratorFunction<CommonOptions & {
  title?: string; titleFont?: string; titleColor?: PaintSpec;
  subtitle?: string; subtitleFont?: string; subtitleColor?: PaintSpec;
  username?: string; usernameFont?: string; usernameColor?: PaintSpec;
  level?: number; currentExp?: number; requiredExp?: number; pointsName?: string;
  bottomText?: string; bottomTextFont?: string; bottomTextColor?: PaintSpec;
  themeColor?: PaintSpec; avatar?: MediaInput; avatarType?: AvatarFallbackType;
}>;
export const rankUp: GeneratorFunction<CommonOptions & {
  title?: string; titleFont?: string; titleColor?: PaintSpec;
  subtitle?: string; subtitleFont?: string; subtitleColor?: PaintSpec;
  username?: string; usernameFont?: string; usernameColor?: PaintSpec;
  communityText?: string; communityTextFont?: string; communityTextColor?: PaintSpec;
  rankName?: string; rankNameFont?: string; rankNameColor?: PaintSpec;
  rankIcon?: MediaInput;
  currentPoints?: number; requirePoints?: number; pointsName?: string;
  bottomText?: string; bottomTextFont?: string; bottomTextColor?: PaintSpec;
  themeColor?: PaintSpec; avatar?: MediaInput; avatarType?: AvatarFallbackType;
}>;
export const uptime: GeneratorFunction<CommonOptions & { totalSeconds?: number; d?: number; h?: number; m?: number; s?: number; bg?: MediaInput; emoji?: string }>;
export const disneyLogo: GeneratorFunction<CommonOptions & { text?: string; text1?: string; text2?: string; castleColor?: PaintSpec; textColor?: PaintSpec; subColor?: PaintSpec; subFont?: string; fontSize?: number; subFontSize?: number }>;
export const multiStroke: GeneratorFunction<CommonOptions & { text: string; textColor?: PaintSpec; strokeColor?: PaintSpec; strokeWidth?: number; fontSize?: number; uppercase?: boolean }>;
export const quotely: GeneratorFunction<CommonOptions & Record<string, any>>;
export const imessage: GeneratorFunction<CommonOptions & { clock?: string; dark?: boolean; image?: MediaInput; name?: string; caption?: string; profilePic?: MediaInput; avatar?: MediaInput; avatarType?: AvatarFallbackType }>;
export const loliLicense: GeneratorFunction<CommonOptions & {
  name?: string; sex?: string; limit?: string; level?: string; birthday?: string; id?: string;
  avatar?: MediaInput; loli?: "auto" | MediaInput; character?: "auto" | MediaInput; photo?: "auto" | MediaInput; waifuCategory?: string;
  is3D?: boolean | { enabled?: boolean; rotate?: number; skewX?: number; skewY?: number; scale?: number; depth?: number; edgeThickness?: number; edgeColor?: PaintSpec; bevel?: boolean; elevation?: number };
  glare?: boolean | { enabled?: boolean; style?: "diagonal" | "radial" | "holographic"; angle?: number; intensity?: number; width?: number; color?: PaintSpec; positionX?: number; positionY?: number };
  shadow?: boolean | { enabled?: boolean; color?: PaintSpec; blur?: number; offsetX?: number; offsetY?: number; groundShadow?: boolean };
  backgroundImage?: MediaInput; backgroundFit?: "cover" | "contain" | "stretch"; backgroundPosition?: "center" | "top" | "bottom" | "left" | "right";
  backgroundBlur?: number; backgroundOpacity?: number; backgroundOverlay?: PaintSpec; backgroundRadius?: number; backgroundVignette?: boolean | number;
  padding?: number; cardColor?: PaintSpec; barColor?: PaintSpec; textColor?: PaintSpec; meshColor?: PaintSpec;
  stampColor?: PaintSpec; stampOpacity?: number; qrColor?: PaintSpec; qrBackground?: PaintSpec;
  bannerText?: string; bannerTextColor?: PaintSpec;
}>;
export const REGISTRY: Readonly<Record<string, GeneratorFunction<any>>>;
export const CATEGORIES: Readonly<{ cards: string[]; logos: string[]; chat: string[]; fun: string[] }>;
export function resolveGenerator(nameOrAlias: string): GeneratorFunction<any> | null;

export const OFFLINE_ERROR_MESSAGE: string;
export function checkInternetConnection(options?: { host?: string; timeoutMs?: number; useCache?: boolean; lookupImpl?: Function }): Promise<boolean>;
export function assertInternetConnection(options?: { host?: string; timeoutMs?: number; lookupImpl?: Function; message?: string }): Promise<true>;
export function logOfflineNoticeOnce(context?: string, message?: string): boolean;
export function resetOfflineNoticeState(): void;
export function resolveFallbackFontForCodePoint(codePoint: number): { folder: string; filename: string; family: string; urls: readonly string[] } | null;

export const DEFAULT_ISSUE_REPORT_URL: string;

export interface MissingGlyphReport {
  id: "canvas_renderer";
  type: "package";
  timestamp: number;
  issue: string;
  glyph: {
    grapheme: string;
    missing: Array<{ char: string; codePoint: string; decimal: number }>;
    clusterCodePoints: string[];
    primaryFamily: string;
    resolvedFamilies: string[];
  };
  technical_data: {
    packageName: string;
    packageVersion: string;
    node: string;
    platform: string;
    arch: string;
    osType: string;
    osRelease: string;
  };
}
export function buildMissingGlyphReport(params: { grapheme?: string; missingCodePoints?: number[]; clusterCodePoints?: number[]; primaryFamily?: string; resolvedFamilies?: string[] }): MissingGlyphReport;
export function reportMissingGlyph(params: { grapheme?: string; missingCodePoints?: number[]; clusterCodePoints?: number[]; primaryFamily?: string; resolvedFamilies?: string[] }, options?: { fetchImpl?: typeof fetch; lookupImpl?: Function }): Promise<{ sent: boolean; deduplicated?: boolean; reason?: string; report?: MissingGlyphReport }>;
export function resetReportedGlyphs(): void;

export interface WaifuCategory {
  readonly key: string;
  readonly label: string;
  readonly aliases: readonly string[];
  readonly providers: readonly { readonly id: string; readonly tag: string }[];
}
export interface WaifuImageResult {
  category: WaifuCategory;
  url: string;
  artist: string | null;
  sourceUrl: string | null;
  provider: string;
  buffer: Buffer;
  mime: string;
  ext: string;
  isGif: boolean;
}
export const WAIFU_SFW_CATEGORIES: readonly WaifuCategory[];
export function resolveWaifuCategory(input: string): WaifuCategory | null;
export function detectImageType(buffer: Buffer): { mime: string; ext: string; isGif: boolean } | null;
export function downloadWaifuImage(url: string, options?: { fetchImpl?: typeof fetch; timeoutMs?: number; staticOnly?: boolean }): Promise<{ buffer: Buffer; mime: string; ext: string; isGif: boolean }>;
export function fetchWaifuImage(categoryOrKey?: string | WaifuCategory, options?: { checkOnline?: boolean; shufflePrimary?: boolean; staticOnly?: boolean; fetchImpl?: typeof fetch; lookupImpl?: Function }): Promise<WaifuImageResult>;
