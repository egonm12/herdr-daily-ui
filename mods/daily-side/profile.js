// Shared profile model. Keep the copies in the daily mods in sync.
import { home, run, setShared, shared, spaces } from "herdr";

const CONFIG = "profile.config.v1";
const PALETTE = ["#486bca", "#398650", "#9258b5", "#217f82", "#a84a76", "#945828"];
const base = { rules: [], newFolder: "", agent: "", gh: [], jiraSite: "", jira: [], tint: "space" };
const defaults = [
  { ...base, id: "work", name: "Work", mark: "W", color: PALETTE[0] },
  { ...base, id: "personal", name: "Personal", mark: "P", color: PALETTE[1], rules: ["~/development/private", "~/.config", "~/.herdr/worktrees/private"] },
];
const config = () => {
  const saved = shared(CONFIG);
  return saved?.profiles?.length ? saved : { profiles: defaults, fallback: "work", assignments: shared("profile.spaces") ?? {} };
};
export const profiles = () => config().profiles;
export const activeProfile = () => profiles().find(p => p.id === shared("profile.active"))?.id ?? config().fallback;
export const profileSettings = (id = activeProfile()) => profiles().find(p => p.id === id) ?? profiles()[0];
export const profileName = id => profileSettings(id).name;
const normalize = path => path.replace(/\\/g, "/").replace(/\/+$/, "") || "/";
const expand = (path, machine) => normalize(!machine && /^~(?:\/|$)/.test(path) ? home() + path.slice(1) : path);
const inside = (path, root) => path === root || path.startsWith(root === "/" ? "/" : root + "/");

export function profileAssignment(space, repo) {
  const c = config();
  if (!space) return { id: c.fallback, reason: "default" };
  const forced = c.assignments[space.id];
  if (forced && c.profiles.some(p => p.id === forced)) return { id: forced, reason: "manual" };
  // A space belongs where it was created (space.folder), never where its terminals cd to later.
  const best = ruleMatch(space.folder, space.machine);
  return best ? { id: best.id, reason: "rule", rule: best.rule } : { id: c.fallback, reason: "default" };
}
/** The profile whose most specific folder rule contains `folder`, or null. */
export function ruleMatch(folder, machine) {
  if (!folder) return null;
  const path = expand(folder, machine);
  let best = null;
  for (const p of config().profiles) for (const rule of p.rules) {
    const root = expand(rule, machine);
    if ((!best || root.length > best.length) && inside(path, root)) best = { id: p.id, rule, length: root.length };
  }
  return best;
}
export const profileOf = (space, repo) => profileAssignment(space, repo).id;
export const inProfile = (space, repo) => Boolean(space) && profileOf(space, repo) === activeProfile();
export const spaceById = id => spaces().find(s => s.id === id);
export const agentInProfile = agent => inProfile(spaceById(agent.space));
export function hiddenNeeds(agents, id) {
  const all = new Map(spaces().map(s => [s.id, s])), seen = shared("profile.seen-blocks") ?? {};
  return agents.filter(a => (a.status === "done" || a.status === "blocked" && seen[a.address] !== a.since)
    && all.has(a.space) && profileOf(all.get(a.space)) === id).length;
}

export function setProfile(id, keepFocus = false) {
  if (!profiles().some(p => p.id === id)) return;
  const from = activeProfile();
  const all = spaces(), shown = all.find(s => s.active);
  const last = { ...(shared("profile.last") ?? {}) };
  if (shown && profileOf(shown) === from && last[from] !== shown.id) {
    last[from] = shown.id;
    setShared("profile.last", last);
  }
  const list = all.filter(s => profileOf(s) === id);
  const target = list.find(s => s.id === last[id]) ?? list[0];
  if (id !== from) {
    setShared("profile.empty-anchor", target ? null : shown?.id ?? null);
    setShared("profile.active", id);
  }
  if (target && !target.active && !keepFocus) {
    setShared("profile.transition", { target: target.id, prior: shown?.id ?? null, at: Date.now() });
  }
  if (!keepFocus && target && !target.active) run("space.select", { id: target.id });
}
export function cycleProfile() {
  const all = profiles();
  setProfile(all[(all.findIndex(p => p.id === activeProfile()) + 1) % all.length].id);
}

// A toast or a direct command to select a space is an explicit jump to that profile.
let followed;
export function followShownSpace() {
  const all = spaces(), shown = all.find(s => s.active);
  const id = activeProfile(), transition = shared("profile.transition");
  const changed = shown?.id !== followed;
  followed = shown?.id;
  if (transition && (shown?.id === transition.prior || !shown) && Date.now() - transition.at < 1500) return;
  if (transition) setShared("profile.transition", null);
  if (shown && (changed || transition) && profileOf(shown) !== id && shared("profile.empty-anchor") !== shown.id) {
    setShared("profile.active", profileOf(shown));
  }
  if (shown && profileOf(shown) === activeProfile()) {
    const last = shared("profile.last") ?? {};
    if (last[activeProfile()] !== shown.id) setShared("profile.last", { ...last, [activeProfile()]: shown.id });
  }
}
export function rememberRepos(pairs) {
  const known = shared("profile.repos") ?? {};
  if (pairs.every(([id, repo]) => !repo || known[id] === repo)) return;
  const next = { ...known };
  for (const [id, repo] of pairs) if (repo) next[id] = repo;
  setShared("profile.repos", next);
}
function save(c) { setShared(CONFIG, c); }
function valueList(v) {
  const list = Array.isArray(v) ? v : String(v ?? "").split(/[,\n]+/);
  return [...new Set(list.map(s => s.trim()).filter(Boolean))];
}
function recordEmptyAnchor(id, shown) {
  if (!spaces().some(s => profileOf(s) === id)) setShared("profile.empty-anchor", shown?.id ?? null);
  else if (shared("profile.empty-anchor") != null) setShared("profile.empty-anchor", null);
}
export function reconcileProfile() {
  const id=activeProfile(), shown=spaces().find(s=>s.active);
  if (shown && inProfile(shown)) return;
  recordEmptyAnchor(id, shown);
  setProfile(id);
}
export function moveSpace(id, profile) {
  const c = config();
  if (!c.profiles.some(p => p.id === profile) || !spaceById(id)) throw Error("Choose an existing space and profile.");
  save({ ...c, assignments: { ...c.assignments, [id]: profile } });
  reconcileProfile();
}
export function assignNewSpace(id, profile) {
  const c=config();
  if (c.profiles.some(p=>p.id===profile)) save({ ...c, assignments: { ...c.assignments, [id]: profile } });
}
export function addProfile() {
  const c = config();
  const p = { ...base, id: `profile-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: "New profile", mark: "N", color: PALETTE.find(color => !c.profiles.some(p => p.color === color)) ?? PALETTE[0] };
  save({ ...c, profiles: [...c.profiles, p] });
  return p;
}
export function updateProfile(id, patch) {
  const c = config(), old = c.profiles.find(p => p.id === id);
  if (!old) throw Error("This profile no longer exists.");
  const p = { ...old, ...patch, id };
  p.name = String(p.name).trim(); p.mark = String(p.mark).trim();
  if (!p.name || [...p.name].length > 64) throw Error("Enter a name of 1–64 characters.");
  if (!p.mark || [...p.mark].length > 8) throw Error("Enter a short mark, such as a letter or emoji.");
  if (!/^#[a-f0-9]{6}$/i.test(p.color)) throw Error("Choose a profile color.");
  p.rules = valueList(p.rules);
  for (const rule of p.rules) {
    if (!/^(?:~(?:\/|$)|\/|[a-z]:[/\\])/i.test(rule)) throw Error("Folder rules must start with ~/ or an absolute path.");
    if (c.profiles.some(other => other.id !== id && other.rules.some(r => expand(r) === expand(rule)))) throw Error(`This folder is already assigned: ${rule}`);
  }
  p.newFolder = String(p.newFolder ?? "").trim();
  if (p.newFolder && !/^(?:~(?:\/|$)|\/|[a-z]:[/\\])/i.test(p.newFolder)) throw Error("Choose an absolute start folder or a path beginning with ~/.");
  p.gh = valueList(p.gh); p.jira = valueList(p.jira).map(s => s.toUpperCase());
  if (p.gh.some(s => !/^[a-z\d][a-z\d-]{0,38}$/i.test(s))) throw Error("Use GitHub account or organization names, without URLs.");
  if (p.jira.some(s => !/^[A-Z][A-Z0-9_]*$/.test(s))) throw Error("Use Jira project keys, such as PROJ.");
  p.jiraSite = String(p.jiraSite ?? "").trim().replace(/^https:\/\//i, "").replace(/\/$/, "").toLowerCase();
  if (p.jiraSite && !/^[a-z0-9][a-z0-9-]*\.atlassian\.net$/.test(p.jiraSite)) throw Error("Use an atlassian.net site, without a path.");
  p.tint = p.tint === "profile" ? "profile" : "space";
  save({ ...c, profiles: c.profiles.map(q => q.id === id ? p : q) });
  if ("rules" in patch) reconcileProfile();
  return p;
}
export function reorderProfile(id, delta) {
  const c = config(), next = [...c.profiles], i = next.findIndex(p => p.id === id), j = i + delta;
  if (i < 0 || !Number.isInteger(j) || j < 0 || j >= next.length) return;
  const [p] = next.splice(i, 1); next.splice(j, 0, p);
  save({ ...c, profiles: next });
}
export function deleteProfile(id, destination) {
  const c = config(), remaining = c.profiles.filter(p => p.id !== id), all = spaces();
  if (!remaining.length || remaining.length === c.profiles.length) throw Error("Keep at least one profile.");
  const members = all.filter(s => profileOf(s) === id);
  const to = destination || (!members.length && remaining[0].id);
  if (!remaining.some(p => p.id === to)) throw Error("Choose where the spaces should go.");
  const previous = activeProfile();
  const assignments = Object.fromEntries(Object.entries(c.assignments).map(([spaceId, p]) => [spaceId, p === id ? to : p]));
  for (const s of members) assignments[s.id] = to;
  save({ profiles: remaining, fallback: c.fallback === id ? to : c.fallback, assignments });
  if (previous === id) {
    setShared("profile.active", to);
    recordEmptyAnchor(to, all.find(s => s.active));
    reconcileProfile();
  }
}
