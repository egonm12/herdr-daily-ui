export const firstLine = value => String(value ?? "").split("\n")[0].trim();
export const messageText = message => { const c = message?.content; if (typeof c === "string") return c.trim(); return (Array.isArray(c) ? c : []).filter(part => part?.type === "text").map(part => part.text ?? "").join("\n").trim(); };

// The active path: follow parentId back from the newest message through
// every entry type (custom and model entries sit in the chain too), keep
// the messages and compactions.
export const parseLines = raw => raw.split("\n").filter(Boolean).flatMap(line => {
  try { return [JSON.parse(line)]; } catch { return []; }
});

export function parseTranscript(raw) { return activePath(parseLines(raw)); }

export function activePath(entries) {
  const byId = new Map(entries.filter(entry => entry.id).map(entry => [entry.id, entry]));
  let current = [...entries].reverse().find(entry => entry.type === "message");
  const active = [], seen = new Set();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    if (current.type === "message" || current.type === "compaction") active.push(current);
    current = byId.get(current.parentId);
  }
  return { entries, active: active.reverse() };
}

// One row per person prompt, and one per agent reply (the agent's last text
// before the next prompt; extra texts count as +N, tool-only messages as work).
export function makeTurns(entries) {
  const turns = [];
  let reply = null;
  for (const entry of entries) {
    if (entry.type === "compaction") {
      turns.push({ id: entry.id ?? `compact-${entry.timestamp}`, role: "compaction", timestamp: entry.timestamp, text: "Gesprek samengevat", count: 0 });
      reply = null;
      continue;
    }
    if (entry.type !== "message") continue;
    const role = entry.message?.role;
    if (role === "user") {
      // A skill invocation arrives as <skill name="x" ...>; show it as /x.
      const raw = messageText(entry.message);
      const skill = raw.match(/^<skill name="([^"]+)"/);
      const text = skill ? `/${skill[1]}${raw.includes("</skill>") ? " " + raw.slice(raw.lastIndexOf("</skill>") + 8).trim() : ""}`.trim() : raw;
      if (!text) continue;
      turns.push({ id: entry.id, role, timestamp: entry.timestamp, text, count: 0 });
      reply = null;
    } else if (role === "assistant") {
      if (!reply) {
        reply = { id: entry.id, role: "assistant", timestamp: entry.timestamp, started: entry.timestamp, text: "", count: 0, work: false };
        turns.push(reply);
      }
      const text = messageText(entry.message);
      reply.timestamp = entry.timestamp;
      if (text) { reply.text = text; reply.count++; } else reply.work = true;
    }
  }
  return turns;
}

const pad = n => String(n).padStart(2, "0");
export const timeLabel = value => {
  const date = new Date(value);
  return Number.isNaN(+date) ? "" : `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
export const durationLabel = ms => {
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  if (hours < 24) return rest ? `${hours}u ${rest}m` : `${hours}u`;
  return `${Math.floor(hours / 24)}d`;
};
export const dayLabel = value => {
  const date = new Date(value), today = new Date();
  if (date.toDateString() === today.toDateString()) return "Vandaag";
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
  return date.toDateString() === yesterday.toDateString() ? "Gisteren" : `${date.getDate()}-${date.getMonth() + 1}-${date.getFullYear()}`;
};
