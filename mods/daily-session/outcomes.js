import { messageText } from "./transcript.js";

const shortPath = (value, cwd, home) => {
  let path = String(value ?? "").replace(/^['"]|['"]$/g, "");
  if (!path) return "";
  if (path.startsWith(home + "/")) path = "~" + path.slice(home.length);
  else if (cwd && path.startsWith(cwd + "/")) path = path.slice(cwd.length + 1);
  return path;
};

export function extractOutcomes(entries, cwd, home, shots = []) {
  const out = [];
  for (const entry of entries) {
    if (entry.type !== "message" || entry.message?.role !== "assistant") continue;
    const blocks = Array.isArray(entry.message.content) ? entry.message.content : [];
    for (const block of blocks) {
      if (block?.type !== "toolCall") continue;
      const name = block.name ?? "", args = block.arguments ?? {};
      const path = shortPath(args.path ?? args.file_path ?? args.filePath, cwd, home);
      if ((name === "write" || name === "edit") && path) {
        const cut = path.lastIndexOf("/");
        out.push({
          kind: "file", label: name === "write" ? "Geschreven:" : "Bewerkt:",
          name: path.slice(cut + 1), folder: cut >= 0 ? path.slice(0, cut + 1) : "", timestamp: entry.timestamp,
        });
      }
      if (name === "bash") {
        const command = String(args.command ?? "");
        const copy = command.match(/\bpbcopy\b/);
        if (copy) {
          const text = command.match(/(?:printf|echo)\s+(?:-[en]\s+)?['"]([^'"]+)/);
          out.push({ kind: "clipboard", label: "Op klembord:", name: text?.[1]?.trim().split(/\s+/).slice(0, 4).join(" ") || "tekst", timestamp: entry.timestamp });
        }
        const commit = command.match(/\bgit\s+commit\b[^\n]*?-(?:m|\s-m)\s+['"]([^'"]+)/);
        if (commit) out.push({ kind: "commit", label: "Gecommit:", name: commit[1], timestamp: entry.timestamp });
        if (/\bgh\s+pr\s+create\b/.test(command)) out.push({ kind: "pr", label: "PR geopend:", name: command.match(/--title\s+['"]([^'"]+)/)?.[1] || "Pull request", timestamp: entry.timestamp });
      }
    }
    const text = messageText(entry.message);
    for (const match of text.matchAll(/https?:\/\/[^\s)\]>]+/g)) {
      try { const url = new URL(match[0]); out.push({ kind: "link", label: "Link:", name: `${url.host}${url.pathname}`, timestamp: entry.timestamp }); } catch {}
    }
  }
  for (const shot of shots) out.push({ kind: "image", label: "Screenshot:", name: shot.title, timestamp: new Date(shotTime(shot)).toISOString() });
  return out.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
}

function shotTime(shot) {
  const m = shot.image.split("/").at(-1).match(/^(\d{4})-(\d\d)-(\d\d)-(\d\d)(\d\d)/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : 0;
}
