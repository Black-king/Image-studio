// Kept ratios for the studio: square, landscape and portrait staples plus the
// two phone/social extremes. Anything else goes through the custom ratio control.
export const RATIO_PRESETS = ["1:1", "16:9", "9:16", "3:2", "2:3", "21:9", "9:21"];

export const CUSTOM_RATIO = "custom";

export const SIZE_TIERS = [
  { tier: "1k", label: "1K", base: 1024 },
  { tier: "2k", label: "2K", base: 2048 },
  { tier: "4k", label: "4K", base: 3840 },
];

export const QUALITY_OPTIONS = [
  { value: "auto", label: "自动" },
  { value: "ultra", label: "超高" },
  { value: "high", label: "高" },
  { value: "medium", label: "中" },
  { value: "low", label: "低" },
];

export function clampDimension(value) {
  return Math.min(3840, Math.max(256, Math.round(Number(value || 1024) / 16) * 16));
}

export function ratioDimensions(ratio, tier) {
  const [ratioWidth, ratioHeight] = ratio.split(":").map(Number);
  const base = SIZE_TIERS.find((entry) => entry.tier === tier)?.base || 3840;
  const width = ratioWidth >= ratioHeight ? base : Math.round((base * ratioWidth) / ratioHeight);
  const height = ratioWidth >= ratioHeight ? Math.round((base * ratioHeight) / ratioWidth) : base;
  return { width: clampDimension(width), height: clampDimension(height) };
}

export function closestRatio(value) {
  return RATIO_PRESETS.reduce(
    (closest, ratio) => {
      const [width, height] = ratio.split(":").map(Number);
      return Math.abs(width / height - value) < Math.abs(closest[0] / closest[1] - value) ? [width, height, ratio] : closest;
    },
    [1, 1, "1:1"],
  )[2];
}

// Accepts "16:9", "16/9", "16：9", "2.35" (means 2.35:1) and returns a
// normalized label plus the numeric aspect value. Values are clamped to the
// API's 1:21..21:1 range. Unreadable input returns null.
export function parseRatio(input) {
  const text = String(input ?? "").trim().replace(/[：]/g, ":").replace(/[/]/g, ":");
  let ratioWidth;
  let ratioHeight;
  const pair = text.match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
  const decimal = text.match(/^(\d+(?:\.\d+)?)$/);
  if (pair) {
    ratioWidth = Number(pair[1]);
    ratioHeight = Number(pair[2]);
  } else if (decimal) {
    ratioWidth = Number(decimal[1]);
    ratioHeight = 1;
  } else {
    return null;
  }
  if (!(ratioWidth > 0) || !(ratioHeight > 0)) return null;
  const value = ratioWidth / ratioHeight;
  if (value < 1 / 21 || value > 21) return null;

  // A decimal typed on its own reads best as "x.x:1"; a whole pair stays a pair.
  if (!pair) {
    const round = (n) => (Math.round(n * 100) / 100).toString();
    return { label: `${round(ratioWidth)}:${round(ratioHeight)}`, value };
  }
  return { label: ratioLabel(ratioWidth, ratioHeight), value };
}

// Shrinks a ratio to the smallest readable whole pair ("1000:375" -> "8:3"),
// falling back to one decimal when no small whole pair fits.
function ratioLabel(ratioWidth, ratioHeight) {
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const scale = 1000;
  const a = Math.round(ratioWidth * scale);
  const b = Math.round(ratioHeight * scale);
  const divisor = gcd(a, b);
  const w = a / divisor;
  const h = b / divisor;
  if (w <= 99 && h <= 99) return `${w}:${h}`;
  const round = (n) => (Math.round(n * 10) / 10).toString();
  return `${round(ratioWidth)}:${round(ratioHeight)}`;
}

export function formatRatioFromDimensions(width, height) {
  const w = Number(width || 0);
  const h = Number(height || 0);
  if (!(w > 0) || !(h > 0)) return "1:1";
  // A 4K render is 3840x2160 or 2160x3840, so shrink the pair first; when no
  // small whole pair exists, fall back to a one-decimal ratio.
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const aw = Math.round(w);
  const ah = Math.round(h);
  const divisor = gcd(aw, ah);
  const sw = aw / divisor;
  const sh = ah / divisor;
  if (sw <= 99 && sh <= 99) return `${sw}:${sh}`;
  const round = (n) => (Math.round(n * 10) / 10).toString();
  return `${round(aw / ah)}:1`;
}

export function tierOf(width, height) {
  const longest = Math.max(Number(width || 0), Number(height || 0));
  return longest >= 3000 ? "4k" : longest >= 1700 ? "2k" : "1k";
}

// Soft estimate while the upstream request is in flight (capped below 100).
export function estimatedProgress(elapsedSeconds) {
  if (elapsedSeconds < 6) return 8 + elapsedSeconds * 3;
  if (elapsedSeconds < 30) return 26 + (elapsedSeconds - 6) * 1.35;
  if (elapsedSeconds < 90) return 58 + (elapsedSeconds - 30) * 0.45;
  return 85 + Math.min(7, (elapsedSeconds - 90) * 0.06);
}