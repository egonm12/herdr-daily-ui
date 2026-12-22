// Groups a session's prompts and outcomes into episodes.
// Episode boundaries come from the summary (firstPromptIndex) when it has
// them, and otherwise from pauses of 10 minutes or more.
import { firstLine } from "./transcript.js";

const PAUSE = 10 * 60 * 1000;
const at = value => Date.parse(value) || 0;

export function buildEpisodes(turns, outcomes, summaryEpisodes = []) {
  const prompts = turns.filter(turn => turn.role === "user");
  if (!prompts.length) return [];

  let starts = summaryEpisodes
    .map(item => item.firstPromptIndex)
    .filter(index => index >= 0 && index < prompts.length);
  if (!starts.includes(0)) starts.unshift(0);
  starts = [...new Set(starts)].sort((a, b) => a - b);
  // No summary yet: split at pauses.
  if (starts.length === 1 && !summaryEpisodes.length) {
    for (let i = 1; i < prompts.length; i++) {
      if (at(prompts[i].timestamp) - at(prompts[i - 1].timestamp) >= PAUSE) starts.push(i);
    }
  }

  const last = turns.at(-1);
  const episodes = starts.map((start, n) => {
    const end = starts[n + 1] ?? prompts.length;
    const own = prompts.slice(start, end);
    const from = at(own[0].timestamp);
    const until = n + 1 < starts.length ? at(prompts[end].timestamp) : Infinity;
    const lastOwn = turns.filter(turn => at(turn.timestamp) >= from && at(turn.timestamp) < until).at(-1) ?? last;
    const title = summaryEpisodes.find(item => item.firstPromptIndex === start)?.title || firstLine(own[0].text);
    return {
      id: `ep-${start}`,
      title,
      start: from,
      end: at(lastOwn?.timestamp) || from,
      prompts: own,
      outcomes: dedupeFiles(outcomes.filter(item => at(item.timestamp) >= from && at(item.timestamp) < until)),
    };
  });

  // Mark gaps between episodes so the panel can draw a pause divider.
  for (let i = 1; i < episodes.length; i++) {
    const gap = episodes[i].start - episodes[i - 1].end;
    if (gap >= PAUSE) episodes[i].pauseBefore = gap;
  }
  return episodes;
}

// A file edited several times in one episode shows once, at its last edit,
// with "Geschreven" winning over "Bewerkt".
function dedupeFiles(items) {
  const last = new Map();
  items.forEach((item, i) => { if (item.kind === "file") last.set(item.folder + item.name, i); });
  const wrote = new Set(items.filter(item => item.kind === "file" && item.label === "Geschreven:").map(item => item.folder + item.name));
  return items.flatMap((item, i) => {
    if (item.kind !== "file") return [item];
    const key = item.folder + item.name;
    if (last.get(key) !== i) return [];
    return [wrote.has(key) ? { ...item, label: "Geschreven:" } : item];
  });
}

// "1 bestand · 2 klembord · 1 screenshot"
export function countLabel(outcomes) {
  const n = kinds => outcomes.filter(item => kinds.includes(item.kind)).length;
  const parts = [];
  const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
  const files = n(["file"]); if (files) parts.push(plural(files, "bestand", "bestanden"));
  const clip = n(["clipboard"]); if (clip) parts.push(`${clip} klembord`);
  const commits = n(["commit"]); if (commits) parts.push(plural(commits, "commit", "commits"));
  const prs = n(["pr"]); if (prs) parts.push(`${prs} PR`);
  const shots = n(["image"]); if (shots) parts.push(plural(shots, "screenshot", "screenshots"));
  const links = n(["link"]); if (links) parts.push(plural(links, "link", "links"));
  return parts.join(" · ");
}
