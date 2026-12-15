#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createCanvas } from "@napi-rs/canvas";
import {
  CATEGORIES,
  CanvasValidationError,
  DEFAULT_WATERMARK_TEXT,
  OFFLINE_ERROR_MESSAGE,
  REGISTRY,
  WAIFU_SFW_CATEGORIES,
  assertInternetConnection,
  SUPPORTED_EMOJI_FAMILIES,
  SUPPORTED_QUALITIES,
  botCard,
  checkInternetConnection,
  configure,
  connected,
  createDefaultAvatarCanvas,
  disneyLogo,
  fetchWaifuImage,
  greeting,
  imessage,
  levelUp,
  loliLicense,
  multiStroke,
  quotely,
  rankUp,
  resolveGenerator,
  resolveScriptFontForCodePoint,
  uptime,
} from "../src/index.js";

const execFileAsync = promisify(execFile);
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-renderer-test-"));
configure({ cacheDir: path.join(tmpDir, "cache"), logLevel: "error", defaultEmojiFamily: "off" });

let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log(`  [PASS] ${name}`); }

const makeSamplePng = async (w, h, color) => {
  const c = createCanvas(w, h);
  const ctx = c.getContext("2d");
  ctx.fillStyle = color; ctx.fillRect(0, 0, w, h);
  return c.encode("png");
};

console.log("Running @pikabotz/canvas-renderer test suite...");

await test("Registry, categories, default watermark & on-demand Cuneiform script resolver", async () => {
  assert.equal(Object.keys(REGISTRY).length, 11);
  assert.deepEqual(Object.keys(CATEGORIES), ["cards", "logos", "chat", "fun"]);
  assert.equal(resolveGenerator("lolilice"), loliLicense);
  assert.equal(resolveGenerator("qc"), quotely);
  assert.equal(resolveGenerator("imsg"), imessage);
  assert.equal(DEFAULT_WATERMARK_TEXT, "@pikabotz/CanvasRenderer");
  assert.ok(SUPPORTED_QUALITIES.includes("360p") && SUPPORTED_QUALITIES.includes("8k"));
  assert.ok(SUPPORTED_EMOJI_FAMILIES.includes("apple") && SUPPORTED_EMOJI_FAMILIES.includes("twemoji"));
  assert.equal(resolveScriptFontForCodePoint("𒀖".codePointAt(0))?.filename, "NotoSansCuneiform-Regular.ttf");
});

await test("3-tier input validator catches bad quality, format, version, bubbles > 10 & missing required fields", async () => {
  await assert.rejects(() => quotely({ text: "Hi", quality: "99k" }), CanvasValidationError);
  await assert.rejects(() => quotely({ text: "Hi", format: "bmp" }), CanvasValidationError);
  await assert.rejects(() => disneyLogo({ text: "Hi", version: 99 }), CanvasValidationError);
  await assert.rejects(() => botCard({ botName: "Pika", version: "3.5.7", templateVersion: 99 }), CanvasValidationError);
  await assert.rejects(() => quotely({ bubbles: Array.from({ length: 11 }, (_, i) => ({ text: `${i}` })) }), CanvasValidationError);
  await assert.rejects(() => quotely({}), CanvasValidationError);
});

await test("Default person & multi-head group fallback avatars render cleanly", async () => {
  assert.equal(createDefaultAvatarCanvas(256, { type: "person" }).width, 256);
  assert.equal(createDefaultAvatarCanvas(256, { type: "group" }).width, 256);
});

await test("Dual API (options object + fluent chain), PNG/JPG/WebP buffers & atomic .toFile() outputs", async () => {
  const sampleArt = await makeSamplePng(320, 320, "#6366f1");

  const d1 = await disneyLogo({ text: "PikaBotz", quality: "360p" });
  assert.equal(d1[0], 0x89);
  const d2File = await disneyLogo().version(2).text1("PikaBotz").text2("Studios").quality("360p").format("jpg", { quality: 88 }).toFile(path.join(tmpDir, "disney.jpg"));
  assert.equal(d2File.format, "jpg");
  assert.equal(d2File.buffer[0], 0xff);
  assert.equal(d2File.buffer[1], 0xd8);

  const llFlat = await loliLicense({ name: "✧𝕻𝖎𝖐𝖆✨", bureauTitle: "Pika Bureau ★", sex: "weeb", level: "VIP ✨", bannerText: "CERTIFIED ★ LICENSE", loli: sampleArt, quality: "360p" });
  assert.equal(llFlat[0], 0x89);
  const ll3D = await loliLicense()
    .name("Pika 3D").loli(sampleArt).background(["#0f172a", "#312e81"]).backgroundVignette(0.4)
    .is3D({ rotate: -8, skewX: -0.05, edgeThickness: 20, bevel: true })
    .glare({ style: "holographic", intensity: 0.3 })
    .shadow({ blur: 70, offsetX: -30, offsetY: 45 })
    .watermark({ position: "top-left", offsetX: 12, offsetY: 8, opacity: 0.45 })
    .quality("480p").toBuffer("webp");
  assert.equal(ll3D.subarray(0, 4).toString("ascii"), "RIFF");

  const qBuf = await quotely()
    .quality("480p").backgroundImage(sampleArt).backgroundBlur(4)
    .bubbles([
      { name: "Pika", avatarType: "person", text: "Line 1\n\nLine 2", photo: sampleArt, photoBorder: "tb", avatarRing: { color: "rainbow" } },
      { name: "Group", avatarType: "group", side: "right", bubbleColor: ["#0f172a", "#1e1b4b"], textColor: "#fff", text: "Multi-head fallback!" },
    ]).toBuffer("png");
  assert.equal(qBuf[0], 0x89);

  for (const [label, promise] of [
    ["multiStroke", multiStroke({ text: "PIKA", quality: "360p" })],
    ["imessage", imessage({ name: "Pika", caption: "Hey!", quality: "360p" })],
    ["connected", connected({
      title: "PIKABOTZ",
      bodyText: "ONLINE",
      bgText: "V1",
      themeColor: "#38bdf8",
      titleColor: "#ffffff",
      bodyTextColor: "ocean",
      bgTextColor: "#38bdf8",
      bgTextOpacity: 0.25,
      backgroundBlur: 4,
      backgroundBrightness: 0.9,
      backgroundShadow: true,
      shadowColor: "#000000",
      shadowOpacity: 0.85,
      outlineColor: "#38bdf8",
      outlineOpacity: 0.8,
      outlineBlur: 6,
      textShadowColor: "#000000",
      textShadowOpacity: 0.75,
      textShadowBlur: 14,
      quality: "360p",
    })],
    ["botCard", botCard({
      botName: "PikaBotz",
      botNameFont: "archivo",
      botNameColor: "sunset",
      subtitle: "Modular assistant",
      subtitleFont: "sf-pro",
      subtitleColor: "#e2e8f0",
      subtitleOpacity: 0.85,
      version: "3.5.7",
      headline: "WELCOME!",
      headlineColor: "aurora",
      pills: [
        { title: "With Icon", icon: sampleArt },
        { title: "Text Only" },
      ],
      pillsFont: "sf-pro",
      pillsColor: "#ffffff",
      pillsOpacity: 0.9,
      quality: "360p",
    })],
    ["greeting (default ✨ badge + ordinal + rainbow ring)", greeting({
      greetingText: "WELCOME",
      gcName: "PikaBotz Community",
      memberName: "Pika-Kun Long Name Test",
      memberCount: 42,
      themeColor: "#38bdf8",
      memberAvatarRing: true,
      memberAvatarRingColor: "rainbow",
      memberNameShadow: true,
      memberNameShadowColor: "#000000",
      backgroundBlur: 12,
      quality: "360p",
    })],
    ["greeting (TG platform + custom colors)", greeting({
      greetingText: "GOODBYE",
      greetingColor: "#f70c0c",
      gcName: "Devs Hub",
      gcNameColor: "#e2e8f0",
      memberName: "Alex",
      memberNameColor: "sunset",
      memberCount: "21st Legend",
      memberCountColor: "#facc15",
      platform: "TG",
      quality: "360p",
    })],
    ["levelUp (custom theme + typography)", levelUp({
      title: "POWER UP",
      subtitle: "AWESOME JOB!",
      username: "Pika ✨",
      usernameColor: "#ffffff",
      level: 12,
      currentExp: 420,
      requiredExp: 1000,
      pointsName: "XP",
      bottomText: "UNSTOPPABLE!",
      themeColor: "#38bdf8",
      quality: "360p",
    })],
    ["rankUp (custom theme + rankIcon + currentPoints/requirePoints)", rankUp({
      title: "RANK UP",
      subtitle: "NEW TIER UNLOCKED!",
      username: "Pika ✨",
      communityText: "Elite Member",
      rankName: "Diamond x2",
      rankIcon: sampleArt,
      currentPoints: 4500,
      requirePoints: 7500,
      pointsName: "PTS",
      bottomText: "KEEP CLIMBING!",
      themeColor: "emerald",
      quality: "360p",
    })],
    ["uptime v1", uptime({ version: 1, d: 2, h: 5, m: 30, s: 12, quality: "360p" })],
    ["uptime v2", uptime({ version: 2, totalSeconds: 192612, quality: "360p" })],
  ]) {
    const buf = await promise;
    assert.ok(Buffer.isBuffer(buf) && buf.length > 500, `${label} must produce a valid image buffer`);
  }
});

await test("Shared online connectivity service, multi-provider waifu engine & loliLicense auto offline guard", async () => {
  assert.ok(WAIFU_SFW_CATEGORIES.length >= 4);

  // 1) Offline check returns false and assertInternetConnection throws clean error
  const offlineLookup = async () => { throw new Error("ENOTFOUND"); };
  const onlineLookup = async () => ({ address: "142.250.190.78", family: 4 });
  assert.equal(await checkInternetConnection({ lookupImpl: offlineLookup }), false);
  assert.equal(await checkInternetConnection({ lookupImpl: onlineLookup }), true);
  await assert.rejects(
    () => assertInternetConnection({ lookupImpl: offlineLookup }),
    (err) => err?.code === "ERR_OFFLINE" && err.message === OFFLINE_ERROR_MESSAGE,
  );

  // 2) Multi-provider failover: first provider 503 -> second succeeds with valid PNG
  const pngBuf = await makeSamplePng(64, 64, "#ec4899");
  let metaCalls = 0;
  const mockFetch = async (url) => {
    if (String(url).includes("img.example.test/waifu.png")) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "image/png" }),
        async arrayBuffer() { return pngBuf.buffer.slice(pngBuf.byteOffset, pngBuf.byteOffset + pngBuf.byteLength); },
      };
    }
    metaCalls++;
    if (metaCalls === 1) return { ok: false, status: 503, async json() { return null; } };
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          results: [{ url: "https://img.example.test/waifu.png", artist_name: "TestArtist" }],
          items: [{ url: "https://img.example.test/waifu.png" }],
          image: { original: { url: "https://img.example.test/waifu.png" } },
        };
      },
    };
  };
  const fetched = await fetchWaifuImage("waifu", {
    checkOnline: true,
    shufflePrimary: false,
    staticOnly: true,
    fetchImpl: mockFetch,
    lookupImpl: onlineLookup,
  });
  assert.equal(fetched.mime, "image/png");
  assert.ok(Buffer.isBuffer(fetched.buffer) && fetched.buffer.length === pngBuf.length);
  assert.ok(metaCalls >= 2, "Expected failover to second provider after first returned HTTP 503");

  // 3) loliLicense({ loli: "auto" }) throws clear offline error when internet check reports offline
  configure({ onlineCheck: async () => false });
  try {
    await assert.rejects(
      () => loliLicense({ name: "Offline User", loli: "auto", quality: "360p" }),
      (err) => err?.code === "ERR_OFFLINE" && err.message.includes("Internet connection is needed for online mode"),
    );
  } finally {
    configure({ onlineCheck: null });
  }
});

await test("CLI list, info & direct file generation work end-to-end", async () => {
  const cliPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "canvas-renderer.js");
  const listOut = await execFileAsync(process.execPath, [cliPath, "list"]);
  assert.ok(listOut.stdout.includes("loliLicense") && listOut.stdout.includes("quotely"));

  const outFile = path.join(tmpDir, "cli-quote.webp");
  const genOut = await execFileAsync(process.execPath, [
    cliPath, "quotely", "--name", "CLI User", "--text", "Hello from CLI!",
    "--quality", "360p", "--format", "webp", "--emojiFamily", "off", "--output", outFile,
  ]);
  assert.ok(genOut.stdout.includes("Rendered quotely"));
  assert.ok((await fs.stat(outFile)).size > 500);
});

await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
console.log(`\nALL ${passed} @pikabotz/canvas-renderer tests passed!`);
