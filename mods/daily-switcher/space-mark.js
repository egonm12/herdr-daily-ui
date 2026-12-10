// Keep this module identical in daily-side and the daily tab and space switchers.
import { shared } from "herdr";

const DEFAULT_COLOR = "ansi6";
const STRONG = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
const spaceHues = [...Object.values(STRONG), "#367b9d", "#986e34", "#8a536d"];
export const color = (t, id) => {
  const saved = shared("space.colors")?.[id];
  if (saved) return /^#[0-9a-f]{6}$/i.test(saved) ? saved : STRONG[saved] ?? t[saved] ?? STRONG[DEFAULT_COLOR];
  if (!id) return STRONG[DEFAULT_COLOR];
  const hash = [...id].reduce((n, c) => Math.imul(n ^ c.codePointAt(0), 16777619), 2166136261);
  return spaceHues[(hash >>> 0) % spaceHues.length];
};
export const markInk = (fill) => {
  const rgb = hex(fill) ?? [0, 0, 0];
  const light = rgb.map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return light[0] * 0.2126 + light[1] * 0.7152 + light[2] * 0.0722 > 0.179 ? "#000000" : "#ffffff";
};
export const hex = (c) => { const m = /^#?([0-9a-f]{6})/i.exec(c || ""); return m ? [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)) : null; };
export const initials = name => (name || "?").trim().split(/[\s-]+/).slice(0, 2).map(x => [...x][0]?.toUpperCase()).join("");
