# @pikabotz/canvas-renderer

Create crisp **360p–8K** chat quotes, fake iMessage screenshots, 3D license cards, fairytale logos, and bot/community cards in Node.js — with built-in **Unicode + Apple/Twemoji/Noto Emoji** rendering, **PNG/JPG/WebP** output, and a **CLI**.

## Install

```bash
npm install @pikabotz/canvas-renderer @napi-rs/canvas
```

> **Two ways to call every generator — pick whichever you like:**
> * **Object style:** `await quotely({ name: "Pika", text: "Hi!" })`
> * **Chain style:** `await quotely().name("Pika").text("Hi!").toBuffer()` (or `.toFile("./out.png")`)

---

## Practical Examples (Copy & Paste)

Jump straight to any generator below. Rich generators include both a **Quick** copy-paste snippet and a **Detailed** deep-customization guide.

* **Chat:** [Quotely](#1-quotely-chat) • [iMessage Screenshot](#2-imessage-screenshot-chat)
* **Fun:** [Loli License (2D & Real 3D)](#3-loli-license-fun)
* **Logos:** [Disney Logo (v1 & v2)](#4-disney-logo-logos) • [Multi Stroke Text](#5-multi-stroke-text-logos)
* **Cards:** [Connected Banner](#6-connected-banner-cards) • [Bot Card](#7-bot-card-cards) • [Greeting (Welcome / Goodbye)](#8-greeting-cards) • [Uptime (v1 & v2)](#9-uptime-cards) • [Level Up](#10-level-up-cards) • [Rank Up](#11-rank-up-cards)
* **Terminal:** [CLI Quick Commands](#cli-quick-commands)

---

### 1. Quotely (`chat`)

<!-- 1080p Showcase Previews: drop files into docs/examples/ -->
| Quick Output | Detailed Multi-Bubble Output |
| :---: | :---: |
| <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/quotely-quick.webp" alt="Quotely Quick Example (1080p)" width="420" /> | <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/quotely-detailed.webp" alt="Quotely Detailed Example (1080p)" width="420" /> |

**Quick (Default Usage)**
```js
import { quotely } from "@pikabotz/canvas-renderer";

// Returns a transparent PNG Buffer (or pass output: "./quote.webp" to save directly)
const buffer = await quotely({
  avatar: "https://example.com/avatar.jpg", // path, URL, Buffer, or omit for default contact icon
  name: "Pika-Kun",
  text: "Hello world! 🖤🥀",
});
```

<details>
<summary><b>Detailed (Deep Customization — Multi-Bubble, Gradients, Rainbow Ring, Photo Borders, Quoted Preview &amp; Cropped BG)</b></summary>

```js
import { quotely } from "@pikabotz/canvas-renderer";

await quotely()
  .quality("4k")                              // 360p | 480p | 720p | 1080p | 2k | 4k | 8k
  .emojiFamily("apple")                       // apple | twemoji | openmoji | noto | local | off
  .backgroundImage("./wallpaper.jpg")         // cover-cropped tightly to bubbles (never expands canvas!)
  .backgroundBlur(6)
  .backgroundOverlay("rgba(15,23,42,0.45)")
  .backgroundRadius(28)
  .bubbles([                                  // Supports 1 to 10 bubbles!
    {
      avatar: "./user1.png",
      avatarRing: { enabled: true, color: "rainbow", width: 7, gap: 4 },
      name: "Pika-Kun",
      subName: "+91 98765 43210",
      nameColor: "sunset",                    // solid hex OR gradient array/string/preset
      nameFont: "archivo",                    // sf-pro | archivo | brush | squid | ocr | sonic | disney
      nameFontSize: 40,
      bubbleColor: "#ffffff",
      text: "Check out this photo with top/bottom borders!\n\nLine breaks work cleanly too.",
      textColor: "#111827",
      timestamp: "10:42 AM",
      quoted: {
        name: "Quoted User",
        nameColor: "ocean",
        text: "Can it preview quoted photos?",
        image: "./thumb.jpg",
        barColor: "rainbow",
      },
      photo: "./photo.jpg",
      photoBorder: "tb",                      // "none" (borderless) | "full" | "tb" (top & bottom only)
      photoBorderColor: "rainbow",
      photoBorderWidth: 4,
    },
    {
      side: "right",
      avatarType: "group",                    // multi-head group fallback if no avatar provided
      name: "Dev Squad",
      nameColor: "#38bdf8",
      bubbleColor: ["#0f172a", "#1e1b4b"],
      text: "Adding up to 10 bubbles is just adding objects to bubbles[].",
      textColor: "#f8fafc",
      timestamp: "10:43 AM",
    },
  ])
  .format("webp", { quality: 92 })
  .toFile("./out/quotely-detailed.webp");
```
</details>

---

### 2. iMessage Screenshot (`chat`)

| Dark Mode (Default) | Light Mode with Image |
| :---: | :---: |
| <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/imessage-quick.webp" alt="iMessage Quick Example (1080p)" width="300" /> | <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/imessage-detailed.webp" alt="iMessage Detailed Example (1080p)" width="300" /> |

**Quick (Default Usage)**
```js
import { imessage } from "@pikabotz/canvas-renderer";

const buffer = await imessage({
  name: "Pika-Kun",
  caption: "Are we shipping v1.0 today? 🚀",
});
```

<details>
<summary><b>Detailed (Light/Dark Theme, Attached Photo, Clock, Group Fallback &amp; JPG/WebP Output)</b></summary>

```js
import { imessage } from "@pikabotz/canvas-renderer";

await imessage()
  .name("PikaBotz Group")
  .avatarType("group")                        // person | group | channel fallback when avatar omitted
  .clock("9:41")
  .dark(false)                                // true = iOS Dark Mode, false = iOS Light Mode
  .image("./attachment.jpg")
  .caption("New release preview ✨")
  .quality("2k")
  .format("jpg", { quality: 92 })
  .toFile("./out/imessage.jpg");
```
</details>

---

### 3. Loli License (`fun`)

| Flat 2D (Transparent BG) | Real 3D + Holographic Glare + Custom BG |
| :---: | :---: |
| <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/loli-license-quick.webp" alt="Loli License Flat Example (1080p)" width="420" /> | <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/loli-license-3d.webp" alt="Loli License 3D Example (1080p)" width="420" /> |

**Quick (Default Usage)**
```js
import { loliLicense } from "@pikabotz/canvas-renderer";

const buffer = await loliLicense({
  name: "Pika-Kun",
  avatar: "./pfp.jpg",
  loli: "auto", // or "./character.jpg" / URL / Buffer (auto fetches SFW anime art when online)
});
```

<details>
<summary><b>Detailed (Deep Background, Real 3D Extrusion/Tilt, Glare, Shadows &amp; Custom Card Colors)</b></summary>

```js
import { loliLicense } from "@pikabotz/canvas-renderer";

await loliLicense()
  .name("Pika-Kun ✨")
  .sex("weeb")
  .birthday("03/11/2005")
  .level("Cuddles And Kisses")
  .limit("Unlimited")
  .id("000042")
  .avatar("./pfp.jpg")
  .loli("./character.jpg")
  // Deep background options (or keep "transparent")
  .backgroundImage("./studio-bg.jpg")
  .backgroundBlur(10)
  .backgroundOverlay("rgba(15, 23, 42, 0.45)")
  .backgroundVignette(0.45)
  // Real 3D tilt, extruded card thickness slab & specular bevel
  .is3D({ rotate: -8, skewX: -0.05, skewY: 0.025, scale: 0.76, edgeThickness: 22, bevel: true })
  // Glare: "diagonal" | "radial" | "holographic"
  .glare({ style: "holographic", intensity: 0.34, angle: -26 })
  // Drop shadow + ambient ground shadow
  .shadow({ color: "rgba(0,0,0,0.6)", blur: 90, offsetX: -38, offsetY: 55, groundShadow: true })
  // Custom bundled vector QR & seal styling
  .qrColor("gold-metallic")
  .stampColor("#334155")
  .stampOpacity(0.14)
  .quality("4k")
  .toFile("./out/loli-license-3d.png");
```
</details>

---

### 4. Disney Logo (`logos`)

| Version | Normal | Gradient, Color &amp; Custom |
| :---: | :---: | :---: |
| **v1** | <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/disney-logo-v1.webp" alt="Disney Logo v1 Normal (1080p)" width="340" /> | <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/disney-logo-v1-custom.webp" alt="Disney Logo v1 Custom (1080p)" width="340" /> |
| **v2** | <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/disney-logo-v2.webp" alt="Disney Logo v2 Normal (1080p)" width="340" /> | <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/disney-logo-v2-custom.webp" alt="Disney Logo v2 Custom (1080p)" width="340" /> |

**Quick (Default Usage)**
```js
import { disneyLogo } from "@pikabotz/canvas-renderer";

const v1 = await disneyLogo({ text: "PikaBotz" });
const v2 = await disneyLogo({ version: 2, text1: "PikaBotz", text2: "Studios" });
```

<details>
<summary><b>Detailed (Custom Castle Color, Gradients, Background Image &amp; Fonts)</b></summary>

```js
import { disneyLogo } from "@pikabotz/canvas-renderer";

await disneyLogo()
  .version(2)
  .text1("PikaBotz")
  .text2("Originals")
  .background(["#090d16", "#312e81", "#6d28d9"])
  .castleColor("#38bdf8")
  .textColor("gold")
  .subColor("#e2e8f0")
  .quality("4k")
  .toFile("./out/disney-v2.png");
```
</details>

---

### 5. Multi Stroke Text (`logos`)

<img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/multi-stroke.webp" alt="Multi Stroke Text Example (1080p)" width="520" />

```js
import { multiStroke } from "@pikabotz/canvas-renderer";

const buffer = await multiStroke({
  text: "PIKABOTZ",
  textColor: "#ffffff",
  strokeColor: "rainbow",     // any solid color or gradient
  background: "#000000",      // or "transparent"
});
```

---

### 6. Connected Banner (`cards`)

| Default | Detailed (Custom Theme &amp; Colors) |
| :---: | :---: |
| <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/connected.webp" alt="Connected Banner Default Example (1080p)" width="420" /> | <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/connected-detailed.webp" alt="Connected Banner Detailed Example (1080p)" width="420" /> |

**Quick**
```js
import { connected } from "@pikabotz/canvas-renderer";

const buffer = await connected({ title: "PIKABOTZ", bodyText: "CONNECTED" });
```

<details>
<summary><b>Detailed (Colors, Gradients, Background Blur/Brightness, Center Shadow &amp; Text Outlines/Shadows)</b></summary>

```js
await connected()
  .title("MY APP")
  .bodyText("ONLINE")
  .bgText("V2")
  .themeColor("#38bdf8")
  .titleColor("#ffffff")
  .bodyTextColor("ocean")
  .bgTextColor("#38bdf8")
  .bgTextOpacity(0.24)
  .background("./city.jpg")
  .backgroundBlur(6)
  .backgroundBrightness(0.85)
  .backgroundShadow(true)
  .shadowColor("#000000")
  .shadowOpacity(0.92)
  .outlineColor("#38bdf8")
  .outlineOpacity(0.85)
  .outlineBlur(8)
  .textShadowColor("#000000")
  .textShadowOpacity(0.8)
  .textShadowBlur(18)
  .character("./my-character.png") // or `false` for pure typographic banner
  .quality("2k")
  .toFile("./out/connected.webp");
```
</details>

---

### 7. Bot Card (`cards`)

<img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/bot-card.webp" alt="Bot Card Example (1080p)" width="620" />

**Quick**
```js
import { botCard } from "@pikabotz/canvas-renderer";

const buffer = await botCard({
  botName: "PikaBotz",
  subtitle: "Multiplatform automation assistant",
  version: "1.0.0",
});
```

<details>
<summary><b>Detailed (Custom Fonts, Colors, Opacity, Optional Mode Label &amp; Custom Pills Array)</b></summary>

```js
await botCard()
  .botName("PikaBotz")
  .botNameFont("archivo")
  .botNameColor("sunset")
  .subtitle("Fast, modular & scalable.")
  .subtitleFont("sf-pro")
  .subtitleColor("#e2e8f0")
  .subtitleOpacity(0.85)
  .version("2.0.0")
  .modeLabel("(pro⚡)")                 // omit for no mode label
  .headline("WELCOME ABOARD!")
  .headlineFont("archivo")
  .headlineColor("aurora")
  .pills([
    { title: "Fast AI", icon: "./ai-icon.png" },
    { title: "No Icon Pill" },        // omit `icon` for clean text-only pill
    { title: "4K Canvas", icon: "https://example.com/icon.png" },
  ])
  .pillsFont("sf-pro")
  .pillsColor("#f8fafc")
  .pillsOpacity(0.95)
  .avatar("./logo.png")
  .background("./backdrop.jpg")
  .quality("2k")
  .toFile("./out/bot-card.png");
```
</details>

---

### 8. Greeting (`cards`)

| Welcome | Goodbye |
| :---: | :---: |
| <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/greeting-welcome.webp" alt="Welcome Example (1080p)" width="420" /> | <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/greeting-goodbye.webp" alt="Goodbye Example (1080p)" width="420" /> |

**Quick**
```js
import { greeting } from "@pikabotz/canvas-renderer";

const welcome = await greeting({ greetingText: "WELCOME", gcName: "Devs Hub", memberName: "Pika", memberCount: 420 });
const goodbye = await greeting({ greetingText: "GOODBYE", themeColor: "#f70c0c", gcName: "Devs Hub", memberName: "Pika", memberCount: 419 });
```

<details>
<summary><b>Detailed (Custom Typography, Theme/Field Colors, Rainbow Avatar Ring, Background Blur &amp; Platform Badge)</b></summary>

```js
await greeting()
  .greetingText("WELCOME")
  .greetingFont("sf-pro")
  .greetingColor("sunset")
  .gcName("PikaBotz Community")
  .gcNameColor("#e2e8f0")
  .memberName("Alex ✨")
  .memberNameFont("sf-pro")
  .memberNameColor("#ffffff")
  .memberNameShadow(true)
  .memberNameShadowColor("#000000")
  .memberAvatarRing(true)
  .memberAvatarRingColor("rainbow") // default "rainbow" when ring enabled
  .memberCount(1024)                // auto-formats as "1024th Member Count" (1st/2nd/3rd/4th..xxth)
  .memberCountColor("#38bdf8")
  .platform("TG")                   // "WA" | "TG" | omit for ✨ emoji | "none" for blank
  .gcAvatar("./group.png")          // defaults to multi-head group contact silhouette
  .userAvatar("./user.png")         // defaults to person contact silhouette
  .background("./banner.jpg")
  .backgroundBlur(16)
  .quality("2k")
  .toFile("./out/welcome.png");
```
</details>

---

### 9. Uptime (`cards`)

| Version 2 — Swiss Rings (Default) | Version 1 — Classic Gauges |
| :---: | :---: |
| <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/uptime-v2.webp" alt="Uptime v2 Example (1080p)" width="420" /> | <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/uptime-v1.webp" alt="Uptime v1 Example (1080p)" width="420" /> |

**Quick**
```js
import { uptime } from "@pikabotz/canvas-renderer";

const hud = await uptime({ totalSeconds: process.uptime() });
const classic = await uptime({ version: 1, d: 3, h: 14, m: 22, s: 9, bg: "./bg.jpg" });
```

---

### 10. Level Up (`cards`)

| Default (Gold) | Custom (Theme &amp; Typography) |
| :---: | :---: |
| <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/level-up.webp" alt="Level Up Default Example (1080p)" width="380" /> | <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/level-up-custom.webp" alt="Level Up Custom Example (1080p)" width="380" /> |

**Quick**
```js
import { levelUp } from "@pikabotz/canvas-renderer";

const buffer = await levelUp({
  username: "Pika-Kun",
  avatar: "./pfp.jpg",
  level: 25,
  currentExp: 1850,
  requiredExp: 2500,
});
```

<details>
<summary><b>Detailed (Custom Color Theme, Title, Subtitle, Points Name, Bottom Text &amp; Fonts)</b></summary>

```js
await levelUp()
  .title("LEVEL UP")
  .subtitle("CONGRATULATIONS!")
  .username("Pika-Kun ✨")
  .usernameFont("sf-pro")
  .usernameColor("#ffffff")
  .level(25)
  .currentExp(1850)
  .requiredExp(2500)
  .pointsName("XP")
  .bottomText("KEEP GOING!")
  .themeColor("cyan")             // "gold" (default) | "cyan" | "emerald" | "crimson" | "purple" | any #hex
  .quality("2k")
  .toFile("./out/level-up.png");
```
</details>

---

### 11. Rank Up (`cards`)

| Default (Purple) | Custom (Theme &amp; Typography) |
| :---: | :---: |
| <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/rank-up.webp" alt="Rank Up Default Example (1080p)" width="380" /> | <img src="https://cdn.jsdelivr.net/gh/PikaBotz/CanvasRenderer@main/docs/examples/rank-up-custom.webp" alt="Rank Up Custom Example (1080p)" width="380" /> |

**Quick**
```js
import { rankUp } from "@pikabotz/canvas-renderer";

const buffer = await rankUp({
  username: "Pika-Kun",
  communityText: "Elite Member",
  avatar: "./pfp.jpg",
  rankName: "Diamond x2",
  currentPoints: 5200,
  requirePoints: 7500,
});
```

<details>
<summary><b>Detailed (Custom Color Theme, Custom Rank Icon, Typography, Subtitle &amp; Bottom Text)</b></summary>

```js
await rankUp()
  .title("RANK UP")
  .subtitle("RANK UP! KEEP GOING!")
  .username("Pika-Kun ✨")
  .communityText("Elite Member")
  .rankName("Diamond x2")
  .rankIcon("./diamond-badge.png") // optional custom image (path, URL, or Buffer)
  .currentPoints(5200)
  .requirePoints(7500)
  .pointsName("RP")
  .bottomText("YOU'RE DOING GREAT!")
  .themeColor("emerald")           // "purple" (default) | "gold" | "cyan" | "emerald" | "crimson" | any #hex
  .quality("2k")
  .toFile("./out/rank-up.png");
```
</details>

---

### CLI Quick Commands

```bash
# List all categories, generators, versions, qualities, fonts & emoji families
npx canvas-renderer list

# Inspect all parameters for a specific generator
npx canvas-renderer info loliLicense

# Render directly to a PNG, JPG, or WebP file
npx canvas-renderer quotely --name "Pika" --text "Waku waku! 🔥" --quality 2k --output ./quote.webp
npx canvas-renderer loliLicense --name "Pika" --is3D --glare.style holographic --output ./license.png
npx canvas-renderer disneyLogo --version 2 --text1 "PikaBotz" --text2 "Studios" --output ./disney.jpg
```

---
---

<!-- ====================================================================== -->
<!--              SAFE LINE — DEEP TECHNICAL REFERENCE BELOW                -->
<!--   Beginners can stop above! Everything below is optional deep docs.    -->
<!-- ====================================================================== -->

## Technical Reference

Everything below covers global configuration, output pipelines, font/emoji engines, validation, and advanced customization.

### 1. Global Configuration (`configure()`)

Call `configure()` once at application startup to customize caching, logging, concurrency, emoji family, or default quality across all generators:

```js
import { configure } from "@pikabotz/canvas-renderer";

configure({
  cacheDir: "./.cache/canvas-renderer",   // stores downloaded SF-Pro, Noto script fonts & emoji cache
  defaultQuality: "4k",                   // "360p" | "480p" | "720p" | "1080p" | "2k" | "4k" | "8k"
  defaultFormat: "png",                   // "png" | "jpg" | "webp"
  defaultEncodeQuality: 92,               // 1..100 (JPG / WebP)
  defaultEmojiFamily: "apple",            // "apple" | "twemoji" | "openmoji" | "noto" | "local" | "off"
  emojiFallbackOrder: ["twemoji", "openmoji", "noto"],
  maxPixels: 56_000_000,                  // OOM safety pixel cap
  logLevel: "warn",                       // "silent" | "error" | "warn" | "info" | "debug"
  // Optional: automatic GNU Unifont catch-all & missing-glyph issue reporting
  enableUnifontFallback: true,            // auto-downloads GNU Unifont BMP/Upper if Noto/system fonts lack a glyph
  issueReportUrl: "https://webx-pika.vercel.app/api/issues", // default privacy-safe missing-glyph collector (set null/false or CANVAS_RENDERER_ISSUE_REPORT_URL=off to disable)
  // issueReportHeaders: { "x-api-key": "..." },
  // onMissingGlyph: (report) => console.warn(report.issue),
  // Optional: plug in your own logger or heavy job queue (e.g. AnyaBotV3's heavy.run)
  // logger: myLogger,
  // runTask: (meta, fn) => myQueue.run(meta, fn),
});
```

### 2. Universal Input & Output Support

* **Inputs:** Every image parameter (`avatar`, `background`, `backgroundImage`, `photo`, `loli`, `character`, `image`, `bg`) accepts:
  * Local file path (`"./pic.png"`)
  * Remote `http(s)://` URL *(SSRF-protected: blocks loopback, private LAN IPs, link-local metadata endpoints, and enforces a 16 MB limit)*
  * `Buffer` or `Uint8Array`
  * Base64 data URI (`"data:image/png;base64,..."`)
  * Pre-loaded `@napi-rs/canvas` `Image` or `Canvas`
* **Outputs:**
  * Omit `output` (or call `.toBuffer()`) → returns a raw `Buffer` in `png` *(default)*, `jpg`, or `webp`.
  * Pass `output: "./dir/file.webp"` (or call `.toFile("./dir/file.webp")`) → auto-creates directories, writes atomically via temp-file rename, and returns `{ buffer, path, format, width, height, bytes }`.
  * When encoding `jpg`, transparent pixels automatically composite cleanly onto `matteColor` (default `#ffffff`).

### 3. Unified Quality Ladder (`360p` → `8K`)

All 11 generators share the same resolution presets scaled uniformly via `ctx.scale()`:

| Preset | Target Long Edge | Estimated RAM Budget | Max Pixel Cap |
| :--- | :---: | :---: | :---: |
| `360p` | `640 px` | `45 MB` | `0.8 MP` |
| `480p` | `854 px` | `65 MB` | `1.5 MP` |
| `720p` | `1280 px` | `95 MB` | `3.0 MP` |
| `1080p` | `1920 px` | `140 MB` | `6.5 MP` |
| `2k` (`1440p`) | `2560 px` | `200 MB` | `12.5 MP` |
| `4k` (`2160p`, default) | `3840 px` | `300 MB` | `28.0 MP` |
| `8k` (`4320p`) | `7680 px` | `480 MB` | `56.0 MP` |

### 4. Custom Fonts & On-Demand Unicode Script Loader

* **Bundled font aliases:** `default` / `sf-pro`, `archivo`, `brush`, `squid`, `ocr`, `sonic`, `disney`.
* **Register your own `.ttf` / `.otf` font** globally or per-call:

```js
import { registerCustomFont, quotely } from "@pikabotz/canvas-renderer";

// Global registration
await registerCustomFont("./fonts/MyCustomFont.ttf", "MyCustomFont");

// Or per-call via chain/options
await quotely()
  .customFont("MyCustomFont", "./fonts/MyCustomFont.ttf")
  .font("MyCustomFont")
  .name("Custom Typography")
  .text("Works with Unicode + Cuneiform 𒀖 + Emoji 🔥!")
  .toBuffer();
```

* Missing rare Unicode scripts (Cuneiform, Egyptian Hieroglyphs, Runic, Canadian Aboriginal, Devanagari, Arabic, Hebrew, Thai, CJK & CJK Compatibility Forms like `︻`, etc.) are automatically downloaded on demand from official Google Noto fonts into `cacheDir/fonts/`, with **GNU Unifont** (`BMP` + `Upper`) as an automatic last-resort catch-all and multi-font CSS fallback stacks for mixed combining clusters (such as `▄︻̷̿┻̿═━一`). All on-demand downloads verify internet connectivity first and log a single non-throwing warning when offline.

### 5. Emoji Family Picker

Select any emoji style globally via `configure({ defaultEmojiFamily })` or per render via `.emojiFamily(...)`:

| Family | Source |
| :--- | :--- |
| `apple` *(default)* | Apple 160px color emoji with automatic provider fallback |
| `twemoji` | Twitter / X Twemoji |
| `openmoji` | OpenMoji color |
| `noto` | Google Noto Color Emoji |
| `local` | Local PNG/SVG directory configured via `localEmojiDir` |
| `off` | Disable bitmap emoji rendering |

### 6. Footer / Watermark Customization

Every generator supports subtle watermark positioning and styling (defaults to `@pikabotz/CanvasRenderer` in the bottom-right corner):

```js
watermark: {
  position: "bottom-right", // bottom-right | bottom-left | bottom-center | top-right | top-left | top-center
  offsetX: 0,               // nudge left (-) or right (+)
  offsetY: 0,               // nudge up (-) or down (+)
  opacity: 0.55,            // 0..1
  font: "SF-Pro",
  fontSize: 28,
  color: "#ffffff",         // solid color or gradient
  shadow: true,
}
```

### 7. Three-Tier Input Validation

Before any Canvas buffer is allocated, `runAllValidators()` validates:
1. **Common options** (`quality`, `format`, `encodeQuality`, `output`, `version`, `emojiFamily`, `customFonts`, `watermark`)
2. **Category constraints** (e.g., `chat` max 10 bubbles, `cards` progress bounds `0–100`)
3. **Generator schema & custom rules** — throwing a structured `CanvasValidationError` containing `.generator` and `.errors[]`.

### 8. Subpath Imports & Direct Renderer Usage

Import only the renderer in projects that build their own Canvas layouts:

```js
import { getSharedRenderer } from "@pikabotz/canvas-renderer/renderer";
import { createCanvas } from "@napi-rs/canvas";

const renderer = await getSharedRenderer({ ensureFonts: true, ensureApple: true, emojiFamily: "apple" });
const canvas = createCanvas(1200, 300);
const ctx = canvas.getContext("2d");
await renderer.drawText(ctx, "✧𝕻𝖎𝖐𝖆≈𝕶𝖚𝖓𒀖 🖤🥀", { x: 60, y: 150, fontSize: 64, fillStyle: "#ffffff" });
```

Available subpath exports: `@pikabotz/canvas-renderer`, `/renderer`, `/cards`, `/logos`, `/chat`, `/fun`, `/quotely`, `/imessage`, `/loli-license`, `/network`, `/waifu`, `/reporter`.

---

## License

MIT © PikaBotz Inc.
