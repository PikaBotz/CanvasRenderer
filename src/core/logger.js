const LEVELS = Object.freeze({ silent: 0, error: 1, warn: 2, info: 3, debug: 4 });
const ANSI = Object.freeze({
  reset: "\x1b[0m", dim: "\x1b[2m", red: "\x1b[31m",
  green: "\x1b[32m", yellow: "\x1b[33m", cyan: "\x1b[36m", gray: "\x1b[90m",
});

export function createConsoleLogger({ level = "warn", color = true, prefix = "[CanvasRenderer]" } = {}) {
  let currentLevel = LEVELS[String(level || "warn").toLowerCase()] ?? LEVELS.warn;
  const paint = (code, text) => (color ? `${code}${text}${ANSI.reset}` : text);
  const tag = (lvlColor, lvlLabel, opts) => {
    const sub = opts?.label ? ` ${opts.label}` : "";
    return `${paint(ANSI.dim, prefix)}${paint(lvlColor, `${sub} [${lvlLabel}]`)}`;
  };
  return {
    setLevel(nextLevel) { currentLevel = LEVELS[String(nextLevel || "warn").toLowerCase()] ?? LEVELS.warn; },
    getLevel() { return Object.keys(LEVELS).find((k) => LEVELS[k] === currentLevel) || "warn"; },
    error(msg, opts) { if (currentLevel >= LEVELS.error) console.error(`${tag(ANSI.red, "ERROR", opts)} ${msg}`); },
    warn(msg, opts) { if (currentLevel >= LEVELS.warn) console.warn(`${tag(ANSI.yellow, "WARN", opts)} ${msg}`); },
    info(msg, opts) { if (currentLevel >= LEVELS.info) console.log(`${tag(ANSI.cyan, "INFO", opts)} ${msg}`); },
    success(msg, opts) { if (currentLevel >= LEVELS.info) console.log(`${tag(ANSI.green, "OK", opts)} ${msg}`); },
    debug(msg, opts) { if (currentLevel >= LEVELS.debug) console.log(`${tag(ANSI.gray, "DEBUG", opts)} ${msg}`); },
  };
}

export const defaultLogger = createConsoleLogger({ level: process.env.CANVAS_RENDERER_LOG_LEVEL || "warn" });
