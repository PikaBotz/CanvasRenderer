import * as cards from "./cards/index.js";
import * as logos from "./logos/index.js";
import * as chat from "./chat/index.js";
import * as fun from "./fun/index.js";

export { cards, logos, chat, fun };

export const REGISTRY = Object.freeze({
  connected: cards.connected, botCard: cards.botCard, greeting: cards.greeting,
  levelUp: cards.levelUp, rankUp: cards.rankUp, uptime: cards.uptime,
  disneyLogo: logos.disneyLogo, multiStroke: logos.multiStroke,
  quotely: chat.quotely, imessage: chat.imessage,
  loliLicense: fun.loliLicense,
});

export const CATEGORIES = Object.freeze({
  cards: ["connected", "botCard", "greeting", "levelUp", "rankUp", "uptime"],
  logos: ["disneyLogo", "multiStroke"],
  chat: ["quotely", "imessage"],
  fun: ["loliLicense"],
});

export function resolveGenerator(nameOrAlias) {
  const key = String(nameOrAlias || "").trim().toLowerCase();
  if (!key) return null;
  for (const [name, fn] of Object.entries(REGISTRY)) {
    if (name.toLowerCase() === key) return fn;
    if (fn.meta?.aliases?.some((a) => a.toLowerCase() === key)) return fn;
  }
  return null;
}

export * from "./cards/index.js";
export * from "./logos/index.js";
export * from "./chat/index.js";
export * from "./fun/index.js";
