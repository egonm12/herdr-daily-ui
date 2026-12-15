export const firstLine = value => String(value ?? "").split("\n")[0].trim();
export const messageText = message => (message?.content ?? []).filter(part => part.type === "text").map(part => part.text ?? "").join("\n").trim();

export function parseTranscript(raw) {
  const entries = raw.split("\n").filter(Boolean).flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
  const messages = new Map(entries.filter(entry => entry.type === "message").map(entry => [entry.id, entry]));
  let current = [...entries].reverse().find(entry => entry.type === "message");
  const active = [], seen = new Set();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    active.push(current);
    current = messages.get(current.parentId);
  }
  return { entries, active: active.reverse() };
}

export function makeTurns(entries) {
  const turns = [];
  for (const entry of entries) {
    if (entry.type === "compaction") {
      turns.push({ id: entry.id ?? `compact-${entry.timestamp}`, role: "compaction", timestamp: entry.timestamp, text: "Gesprek samengevat", count: 0 });
      continue;
    }
    if (entry.type !== "message") continue;
    const role = entry.message?.role;
    if (role === "user") {
      turns.push({ id: entry.id, role, timestamp: entry.timestamp, text: messageText(entry.message), count: 0, work: false });
    } else if (role === "assistant") {
      let turn = turns.at(-1);
      if (!turn || turn.role !== "user") {
        turn = { id: entry.id, role: "assistant", timestamp: entry.timestamp, text: "", count: 0, work: false };
        turns.push(turn);
      }
      const text = messageText(entry.message);
      if (text) { turn.text = text; turn.count++; }
      else turn.work = true;
    }
  }
  return turns;
}

export const timeLabel = value => {
  const date = new Date(value);
  return Number.isNaN(+date) ? "" : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
};
export const dayLabel = value => {
  const date = new Date(value), today = new Date();
  if (date.toDateString() === today.toDateString()) return "Vandaag";
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
  return date.toDateString() === yesterday.toDateString() ? "Gisteren" : date.toLocaleDateString();
};
