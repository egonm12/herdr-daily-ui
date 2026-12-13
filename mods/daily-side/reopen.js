// Reopen closed tabs: a snapshot of each tab's name, folders and programs is
// kept when it is closed, and "reopen-tab" rebuilds the newest one.
// Scrollback and program state can't come back: closing ends the terminals.
import { exec, panes, run, spaces } from "herdr";
import { activeProfile, profileOf } from "./profile.js";
import { groupState, updateGroups } from "./groups.js";

const KEY = "daily-side.closed-tabs";
const MAX = 20;
const SHELLS = /(^|\/)-?(ba|z|fi|da|k|tc|c)?sh$|(^|\/)(nu|pwsh|xonsh|elvish)$/;
const INTERPRETERS = /^(node|bun|deno|python3?)$/;
const base = s => String(s).split("/").pop();

// The program the pane runs now (agents start inside a shell, so the
// terminal's own argv is the shell), plus the session file it has open.
async function inspect(terminal) {
  try {
    const info = JSON.parse((await exec("hc", ["get", terminal, "--json"], { timeout: 3000 })).stdout);
    const fg = info.foreground;
    if (!fg?.argv?.length || SHELLS.test(fg.argv[0])) return null;
    let argv = [...fg.argv];
    if (INTERPRETERS.test(base(argv[0])) && argv[1]) argv = argv.slice(1);
    argv[0] = base(argv[0]);
    const lsof = await exec("lsof", ["-Fn", "-p", String(fg.pid)], { timeout: 3000 }).catch(() => null);
    const files = (lsof?.stdout ?? "").split("\n").filter(l => l.startsWith("n") && l.endsWith(".jsonl")).map(l => l.slice(1));
    // pi reports its session file as a label (~/.pi/agent/extensions/herdr-session-label.ts):
    // it doesn't keep the file open, so lsof can't see it.
    if (info.labels?.["pi.session"]) files.unshift(info.labels["pi.session"]);
    return resume(argv, files, info.status?.app);
  } catch { return null; }
}

// Drop earlier session flags, then add the one that resumes this session.
function resume(argv, files, app) {
  const name = `${app ?? ""} ${argv[0]}`;
  const strip = (flags, valued) => {
    const out = [];
    for (let i = 0; i < argv.length; i++) {
      if (flags.includes(argv[i])) { if (valued.includes(argv[i])) i++; continue; }
      out.push(argv[i]);
    }
    return out;
  };
  if (/\bpi\b|pi-bolt/.test(name)) {
    const file = files.find(f => f.includes("/sessions/"));
    const a = strip(["-c", "--continue", "-r", "--resume", "--session", "--session-id", "--fork"], ["--session", "--session-id", "--fork"]);
    if (file) return [...a, "--session", file];
    // Started with a session of its own: that one, not the folder's latest.
    if (argv.includes("--session") || argv.includes("--session-id")) return argv;
    return [...a, "--continue"];
  }
  if (/claude/.test(name)) {
    const id = files.map(f => f.match(/\/\.claude\/projects\/[^/]+\/([0-9a-f-]{36})\.jsonl$/)?.[1]).find(Boolean);
    const a = strip(["-c", "--continue", "-r", "--resume", "--session-id"], ["-r", "--resume", "--session-id"]);
    if (id) return [...a, "--resume", id];
    if (a.length !== argv.length && !argv.some(x => x === "-c" || x === "--continue")) return argv;
    return [...a, "--continue"];
  }
  if (/codex/.test(name)) {
    const id = files.map(f => f.match(/rollout-.*-([0-9a-f-]{36})\.jsonl$/)?.[1]).find(Boolean);
    const a = argv.filter(x => x !== "resume" && x !== "--last");
    return id ? [a[0], "resume", id, ...a.slice(1)] : [a[0], "resume", "--last", ...a.slice(1)];
  }
  return argv;
}

function load() {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; }
}

// Resolves once the snapshot is saved: close the tab after that, or the
// programs are gone before their sessions are found.
export async function rememberTab(id) {
  const space = spaces().find(s => s.tabs.some(t => t.id === id));
  const tab = space?.tabs.find(t => t.id === id);
  if (!tab) return;
  const own = panes().filter(p => p.tab === id && p.terminal);
  if (!own.length) return;
  const list = await Promise.all(own.map(async p => ({
    cwd: p.cwd, name: p.name, argv: p.program?.shell ? null : await inspect(p.terminal),
  })));
  const profile = profileOf(space);
  const stack = load().filter(e => e.tab !== id);
  const groups = groupState(space.id), group = groups.members[id];
  stack.push({ tab: id, space: space.id, profile, index: tab.index, name: tab.named ? tab.name : null, panes: list,
    group: group ? { id: group, name: groups.groups[group]?.name ?? "Group" } : null });
  // Keep the newest MAX per profile.
  const count = {};
  const kept = stack.reverse().filter(e => (count[e.profile] = (count[e.profile] ?? 0) + 1) <= MAX).reverse();
  localStorage.setItem(KEY, JSON.stringify(kept));
}

export function reopenTab(cx) {
  const stack = load();
  const open = new Set(spaces().flatMap(s => s.tabs.map(t => t.id)));
  const profile = activeProfile();
  // Only this profile's tabs; drop snapshots of tabs still open (a cancelled close).
  let entry;
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].profile !== profile) continue;
    const [e] = stack.splice(i, 1);
    if (!open.has(e.tab)) { entry = e; break; }
  }
  localStorage.setItem(KEY, JSON.stringify(stack));
  if (!entry) return false;
  const [first, ...rest] = entry.panes;
  // Its own space if it still exists, else the shown space (in this profile).
  const space = spaces().some(s => s.id === entry.space) ? entry.space : undefined;
  const before = new Set(spaces().flatMap(s => s.tabs.map(t => t.id)));
  run("tab.new", { space, name: entry.name ?? undefined, folder: first.cwd ?? undefined, argv: first.argv ?? undefined });
  for (const p of rest) run("terminal.open", { place: "right", folder: p.cwd ?? undefined, argv: p.argv ?? undefined });
  if (space && cx) putBack(cx, space, entry, before);
  return true;
}

// Back to its old place in the row and its old group (recreated if it went).
// spaces() only shows the new tab a moment after tab.new, so wait for it.
function putBack(cx, spaceId, entry, before, tries = 0) {
  const tab = spaces().find(s => s.id === spaceId)?.tabs.find(t => !before.has(t.id));
  if (!tab) {
    if (tries < 60) cx.timer.after(50, c => putBack(c, spaceId, entry, before, tries + 1));
    return;
  }
  if (entry.index && entry.index !== tab.index) run("tab.move", { id: tab.id, index: entry.index });
  if (entry.group) updateGroups(spaceId, s => {
    if (!s.groups[entry.group.id]) s.groups[entry.group.id] = { name: entry.group.name, pinned: false };
    s.members[tab.id] = entry.group.id;
    return s;
  });
}
