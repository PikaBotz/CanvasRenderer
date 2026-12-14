#!/usr/bin/env node
/**
 * CLI for `@pikabotz/canvas-renderer`.
 */

import fs from "node:fs/promises";
import path from "node:path";
import {
  BUNDLED_FONT_ALIASES,
  CATEGORIES,
  CanvasValidationError,
  REGISTRY,
  SUPPORTED_EMOJI_FAMILIES,
  SUPPORTED_FORMATS,
  SUPPORTED_QUALITIES,
  configure,
  resolveGenerator,
} from "../src/index.js";

function coerceValue(raw) {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw === "null") return null;
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  if ((raw.startsWith("{") && raw.endsWith("}")) || (raw.startsWith("[") && raw.endsWith("]"))) {
    try { return JSON.parse(raw); } catch {}
  }
  return raw;
}

function setNested(obj, dottedKey, value) {
  const parts = dottedKey.split(".").filter(Boolean);
  if (parts.length === 1) { obj[parts[0]] = value; return; }
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== "object") cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

function parseCliArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === "-h" || tok === "--help") { flags.help = true; continue; }
    if (tok === "-o") { flags.output = argv[++i]; continue; }
    if (tok === "-q") { flags.quality = argv[++i]; continue; }
    if (tok === "-f") { flags.format = argv[++i]; continue; }
    if (tok === "-v") { flags.version = argv[++i]; continue; }
    if (tok.startsWith("--")) {
      const body = tok.slice(2);
      const eq = body.indexOf("=");
      if (eq > 0) setNested(flags, body.slice(0, eq), coerceValue(body.slice(eq + 1)));
      else if (body.startsWith("no-")) setNested(flags, body.slice(3), false);
      else {
        const vals = [];
        while (i + 1 < argv.length && !argv[i + 1].startsWith("-")) {
          vals.push(argv[++i]);
        }
        if (vals.length === 0) setNested(flags, body, true);
        else if (vals.length === 1) setNested(flags, body, coerceValue(vals[0]));
        else setNested(flags, body, vals.join(" "));
      }
      continue;
    }
    positional.push(tok);
  }
  return { positional, flags };
}

function printHelp() {
  console.log(`
@pikabotz/canvas-renderer CLI

Usage:
  canvas-renderer list
  canvas-renderer info <generator>
  canvas-renderer <generator> [options] --output <file.png|jpg|webp>

Common Options:
  -v, --version <v1|v2>        Generator version
  -q, --quality <preset>       ${SUPPORTED_QUALITIES.join(" | ")} (default: 4k)
  -f, --format <fmt>           ${SUPPORTED_FORMATS.join(" | ")} (auto-detected from --output)
  -o, --output <path>          Output file path (required unless --stdout)
  --encodeQuality <1..100>     JPG / WebP compression quality (default: 92)
  --emojiFamily <family>       ${SUPPORTED_EMOJI_FAMILIES.join(" | ")} (default: apple)
  --font <name>                Bundled font alias or installed family
  --config <job.json>          Load options from a JSON file (CLI flags override)
  --logLevel <level>           silent | error | warn | info | debug
  --stdout                     Write raw image bytes directly to stdout
`);
}

function printList() {
  console.log("\nAvailable Generators by Category:\n");
  for (const [cat, names] of Object.entries(CATEGORIES)) {
    console.log(`  [${cat.toUpperCase()}]`);
    for (const name of names) {
      const m = REGISTRY[name].meta;
      const aliases = m.aliases.length ? ` (aliases: ${m.aliases.join(", ")})` : "";
      console.log(`    • ${m.name.padEnd(14)} ${m.versions.join(", ").padEnd(8)} — ${m.description}${aliases}`);
    }
    console.log("");
  }
  console.log(`Qualities : ${SUPPORTED_QUALITIES.join(", ")}`);
  console.log(`Formats   : ${SUPPORTED_FORMATS.join(", ")}`);
  console.log(`Emojis    : ${SUPPORTED_EMOJI_FAMILIES.join(", ")}`);
  console.log(`Fonts     : ${Object.keys(BUNDLED_FONT_ALIASES).join(", ")}\n`);
}

function printInfo(name) {
  const gen = resolveGenerator(name);
  if (!gen) { console.error(`Unknown generator "${name}". Run "canvas-renderer list" to see available generators.`); process.exit(1); }
  const m = gen.meta;
  console.log(`\n${m.name} (${m.category}) — ${m.description}`);
  console.log(`Versions : ${m.versions.join(", ")} (default: ${m.defaultVersion})`);
  if (m.aliases.length) console.log(`Aliases  : ${m.aliases.join(", ")}`);
  console.log("\nParameters:");
  for (const [field, rule] of Object.entries(m.schema || {})) {
    const parts = [];
    if (rule.type) parts.push(rule.type);
    if (rule.enum) parts.push(`enum(${rule.enum.join("|")})`);
    if (rule.min !== undefined || rule.max !== undefined) parts.push(`range(${rule.min ?? ""}..${rule.max ?? ""})`);
    if (rule.required) parts.push("REQUIRED");
    if (m.defaults[field] !== undefined) parts.push(`default=${JSON.stringify(m.defaults[field])}`);
    console.log(`  --${field.padEnd(20)} ${parts.join(" • ") || "any"}`);
  }
  console.log("");
}

async function main() {
  const { positional, flags } = parseCliArgs(process.argv.slice(2));
  const cmd = positional[0];
  if (!cmd || flags.help) { printHelp(); process.exit(0); }
  if (cmd === "list" || cmd === "ls") { printList(); process.exit(0); }
  if (cmd === "info" || cmd === "help") { if (!positional[1]) { printHelp(); process.exit(0); } printInfo(positional[1]); process.exit(0); }

  const gen = resolveGenerator(cmd);
  if (!gen) { console.error(`Unknown generator "${cmd}". Run "canvas-renderer list" to view all generators.`); process.exit(1); }
  if (flags.logLevel) configure({ logLevel: String(flags.logLevel) });

  let jobOpts = {};
  if (flags.config) jobOpts = JSON.parse(await fs.readFile(path.resolve(String(flags.config)), "utf8"));

  const cliOpts = { ...flags };
  delete cliOpts.config; delete cliOpts.logLevel; delete cliOpts.help;
  const toStdout = Boolean(cliOpts.stdout); delete cliOpts.stdout;

  const finalOpts = { ...jobOpts, ...cliOpts };
  if (!finalOpts.output && !toStdout) finalOpts.output = `./${gen.meta.name}.${finalOpts.format || "png"}`;
  if (toStdout) delete finalOpts.output;

  const startedAt = Date.now();
  const result = await gen(finalOpts);
  const elapsed = Date.now() - startedAt;

  if (toStdout) process.stdout.write(result);
  else console.log(`✅ Rendered ${gen.meta.name} (${result.width}x${result.height}, ${result.format.toUpperCase()}, ${(result.bytes / 1024).toFixed(1)} KB) in ${elapsed}ms -> ${result.path}`);
}

main().catch((err) => {
  console.error(err instanceof CanvasValidationError ? err.message : `❌ Render failed: ${err?.message || err}`);
  process.exit(1);
});
