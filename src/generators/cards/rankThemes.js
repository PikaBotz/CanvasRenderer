export const RANK_THEMES = Object.freeze({
  Bronze: {
    key: "bronze",
    accent: "#cd7f32",
    barStart: "#92400e",
    barEnd: "#d97706",
    glowColor: "#d97706",
    bgStops: ["#120c08", "#1a110a", "#21160d"],
    glowRange: [0.0, 0.24],
    permanentGoldGlow: false,
  },
  Silver: {
    key: "silver",
    accent: "#cbd5e1",
    barStart: "#64748b",
    barEnd: "#e2e8f0",
    glowColor: "#cbd5e1",
    bgStops: ["#0a0e14", "#111824", "#18212f"],
    glowRange: [0.16, 0.36],
    permanentGoldGlow: false,
  },
  Gold: {
    key: "gold",
    accent: "#facc15",
    barStart: "#ca8a04",
    barEnd: "#fde047",
    glowColor: "#facc15",
    bgStops: ["#121108", "#1a180b", "#221f0e"],
    glowRange: [0.26, 0.46],
    permanentGoldGlow: false,
  },
  Platinum: {
    key: "platinum",
    accent: "#2dd4bf",
    barStart: "#0d9488",
    barEnd: "#5eead4",
    glowColor: "#2dd4bf",
    bgStops: ["#071214", "#0b1c20", "#10272c"],
    glowRange: [0.34, 0.54],
    permanentGoldGlow: false,
  },
  Diamond: {
    key: "diamond",
    accent: "#38bdf8",
    barStart: "#0284c7",
    barEnd: "#7dd3fc",
    glowColor: "#38bdf8",
    bgStops: ["#06101b", "#0a1929", "#0f2238"],
    glowRange: [0.44, 0.64],
    permanentGoldGlow: false,
  },
  Sapphire: {
    key: "sapphire",
    accent: "#60a5fa",
    barStart: "#1d4ed8",
    barEnd: "#93c5fd",
    glowColor: "#3b82f6",
    bgStops: ["#070c1b", "#0b142c", "#111d3d"],
    glowRange: [0.52, 0.72],
    permanentGoldGlow: false,
  },
  Ruby: {
    key: "ruby",
    accent: "#fb7185",
    barStart: "#be123c",
    barEnd: "#fda4af",
    glowColor: "#f43f5e",
    bgStops: ["#16080d", "#210c14", "#2b101a"],
    glowRange: [0.60, 0.78],
    permanentGoldGlow: false,
  },
  Emerald: {
    key: "emerald",
    accent: "#34d399",
    barStart: "#047857",
    barEnd: "#6ee7b7",
    glowColor: "#10b981",
    bgStops: ["#06140f", "#0a2018", "#0e2b20"],
    glowRange: [0.68, 0.84],
    permanentGoldGlow: false,
  },
  Master: {
    key: "master",
    accent: "#c084fc",
    barStart: "#7e22ce",
    barEnd: "#d8b4fe",
    glowColor: "#a855f7",
    bgStops: ["#10081a", "#190d29", "#221238"],
    glowRange: [0.76, 0.90],
    permanentGoldGlow: false,
  },
  Legendary: {
    key: "legendary",
    accent: "#f472b6",
    barStart: "#be185d",
    barEnd: "#f9a8d4",
    glowColor: "#ec4899",
    bgStops: ["#170812", "#240c1c", "#301025"],
    glowRange: [0.84, 0.95],
    permanentGoldGlow: false,
  },
  "Legends Ultra": {
    key: "legends_ultra",
    accent: "#fbbf24",
    barStart: "#d97706",
    barMid: "#fef08a",
    barEnd: "#f59e0b",
    glowColor: "#fbbf24",
    bgStops: ["#120d05", "#1c1407", "#261b09"],
    glowRange: [1.0, 1.0],
    permanentGoldGlow: true,
  },
});

export function getRankTheme(rankName = "Bronze x5") {
  const raw = String(rankName || "Bronze x5").trim();
  const isUltra = /^legends\s+ultra/i.test(raw);
  const match = raw.match(/^(.*?)\s+x(\d+)$/i);
  const baseName = isUltra ? "Legends Ultra" : (match ? match[1].trim() : raw);
  const tierNumber = match ? Number.parseInt(match[2], 10) : 1;

  const palette = RANK_THEMES[baseName] || RANK_THEMES.Bronze;
  let glowIntensity;
  if (isUltra || palette.permanentGoldGlow) {
    glowIntensity = 1.0;
  } else {
    const tierFactor = (5 - Math.min(5, Math.max(1, tierNumber))) / 4;
    const [lo, hi] = palette.glowRange;
    glowIntensity = Number((lo + (hi - lo) * tierFactor).toFixed(3));
  }

  return {
    ...palette,
    baseName,
    tierNumber,
    isUltra,
    glowIntensity,
  };
}

const ROMAN_TIERS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
export function formatTierNumeral(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num < 1) return "I";
  return ROMAN_TIERS[num - 1] || String(num);
}

export function parseRankTier(rankInfo = {}) {
  const rawName = String(rankInfo.rank || "Bronze x5").trim();
  const icon = String(rankInfo.icon || "🟤");
  const match = rawName.match(/^(.*?)\s+x(\d+)$/i);
  const baseName = match ? match[1].trim() : rawName;
  const tierNumber = match ? Number.parseInt(match[2], 10) : 1;
  const tierBadge = formatTierNumeral(tierNumber);
  return { fullName: `${baseName} ${tierBadge}`, rawName, baseName, tierNumber, tierBadge, icon, isUltra: Boolean(rankInfo.isUltra || /^legends\s+ultra/i.test(rawName)), theme: rankInfo.theme || null };
}
