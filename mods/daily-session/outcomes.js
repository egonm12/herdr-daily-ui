import { messageText } from "./transcript.js";

const shortPath = (value, cwd, home) => {
  let path = String(value ?? "").replace(/^['"]|['"]$/g, "");
  if (!path) return "";
  if (cwd && path.startsWith(cwd + "/")) return path.slice(cwd.length + 1);
  if (path.startsWith(home + "/")) path = "~" + path.slice(home.length);
  // Outside the session's folder: keep the last two folders only.
  const parts = path.split("/");
  return parts.length > 4 ? `…/${parts.slice(-3).join("/")}` : path;
};

// A readable name for a URL: a Jira key, "repo #12" for GitHub, else host + path.
function linkName(url) {
  const parts = url.pathname.split("/").filter(Boolean);
  const jira = url.pathname.match(/\/browse\/([A-Z][A-Z0-9]+-\d+)/);
  if (jira) return jira[1];
  if (url.host === "github.com" && parts.length >= 2) {
    const [, repo, kind, id] = parts;
    if ((kind === "pull" || kind === "issues") && id) return `${repo} #${id}`;
    if ((kind === "blob" || kind === "tree") && parts.length > 4) return `${repo}: ${parts.at(-1)}`;
    if (kind === "commit" && id) return `${repo} @${id.slice(0, 7)}`;
    return `${parts[0]}/${repo}`;
  }
  const path = parts.length ? `/${parts.slice(-2).join("/")}` : "";
  return `${url.host.replace(/^www\./, "")}${path}`;
}

// What went to the clipboard: echo/printf text (skipping a printf format
// such as '%s'), else the first line of a heredoc, even one cut short.
function clipboardText(command) {
  const printf = command.match(/\bprintf\s+(?:-\S+\s+)*(['"])(.*?)\1(?:\s+(['"])([\s\S]*?)\3)?/);
  const echo = command.match(/\becho\s+(?:-[en]+\s+)*(['"])([\s\S]*?)\1/);
  const inline = printf ? (printf[2].includes("%") ? printf[4] : printf[2]) : echo?.[2];
  const heredoc = command.match(/<<-?\s*['"]?(\w+)['"]?[^\n]*\n([\s\S]*?)(?:\n\s*\1\b|$)/)?.[2];
  const text = (inline ?? heredoc ?? "").split("\n").map(line => line.trim()).find(Boolean) ?? "";
  return text.split(/\s+/).slice(0, 6).join(" ");
}

export { extractLinks } from "./session-links.js";

export function extractOutcomes(entries, cwd, home, shots = []) {
  const out = [];
  const seenLinks = new Set();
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
          const text = clipboardText(command);
          out.push({ kind: "clipboard", label: text ? "Op klembord:" : "Op klembord gezet", name: text, timestamp: entry.timestamp });
        }
        const commit = command.match(/\bgit\s+commit\b[^\n]*?-(?:m|\s-m)\s+['"]([^'"]+)/);
        if (commit) out.push({ kind: "commit", label: "Gecommit:", name: commit[1], timestamp: entry.timestamp });
        if (/\bgh\s+pr\s+create\b/.test(command)) out.push({ kind: "pr", label: "PR geopend:", name: command.match(/--title\s+['"]([^'"]+)/)?.[1] || "Pull request", timestamp: entry.timestamp });
      }
    }
    const text = messageText(entry.message);
    // Each URL once per session, at its first mention.
    for (const match of text.matchAll(/https?:\/\/[^\s)\]>`"'*|]+/g)) {
      try {
        const url = new URL(match[0].replace(/[.,;:!?]+$/, ""));
        const key = `${url.host}${url.pathname.replace(/\/$/, "")}`;
        if (seenLinks.has(key)) continue;
        seenLinks.add(key);
        out.push({ kind: "link", label: "Link:", name: linkName(url), detail: url.host.replace(/^www\./, ""), url: url.href, timestamp: entry.timestamp });
      } catch {}
    }
  }
  for (const shot of shots) out.push({ kind: "image", label: "Screenshot:", name: shot.title, timestamp: new Date(shotTime(shot)).toISOString() });
  return out.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
}

function shotTime(shot) {
  const m = shot.image.split("/").at(-1).match(/^(\d{4})-(\d\d)-(\d\d)-(\d\d)(\d\d)/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : 0;
}
