// Tab groups in the sidebar: groups you make, pinned groups, and their undo.
//
// shared("tabs.groups") = { [spaceId]: {
//   groups:   { [groupId]: { name, pinned } },     groups you made
//   members:  { [tabId]: groupId },                 which tab sits in which of your groups
//   pins:     { [checkoutRoot]: { label, linked, main, auto } },  pinned checkout groups
//   unpinned: [checkoutRoot],                       main checkouts you unpinned (they start pinned)
// } }
// Folds are per window: localStorage `daily-side.fold.<space>.<key>` in the sidebar copy.
// Commands that need the sidebar's own state (folds, worktree scans) are relayed through
// shared("tabs.group-command"), which the sidebar copy picks up on its next render.
import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { closeOverlay, machines, notify, openOverlay, props, run, setShared, shared, spaces } from "herdr";
import { icon } from "./menus.js";

const empty = () => ({ groups: {}, members: {}, pins: {}, unpinned: [] });
export const userKey = id => `g:${id}`;
export const isUserKey = key => typeof key === "string" && key.startsWith("g:");

export function groupState(space) {
  const s = (shared("tabs.groups") ?? {})[space];
  return s ? { ...empty(), ...s } : empty();
}

// Change one space's groups. With `undo`, the state before is kept and a toast offers it back.
export function updateGroups(space, change, undo = null) {
  const all = shared("tabs.groups") ?? {}, before = all[space] ? { ...empty(), ...all[space] } : empty();
  const next = change(JSON.parse(JSON.stringify(before))) ?? before;
  setShared("tabs.groups", { ...all, [space]: next });
  if (undo) {
    setShared("tabs.groups-undo", { space, state: before, at: Date.now() });
    notify({ title: undo, body: "Click to undo", timeout: 5000, action: { name: "daily-side.undo-groups" } });
  }
}

export function undoGroups() {
  const u = shared("tabs.groups-undo");
  if (!u || Date.now() - u.at > 60_000) return notify({ title: "Nothing to undo" });
  setShared("tabs.groups", { ...(shared("tabs.groups") ?? {}), [u.space]: u.state });
  setShared("tabs.groups-undo", null);
  notify({ title: "Undone", timeout: 2000 });
}

export const relay = (c, args = {}) => setShared("tabs.group-command", { c, args, at: Date.now() + Math.random() });

// Move a tab into one of your groups (an id, "new" with a name) or back to its checkout (null).
export function moveTab(space, tab, target, name = "New group", title = "Tab") {
  let label = name;
  updateGroups(space, s => {
    if (target === "new") {
      const id = Math.random().toString(36).slice(2, 9);
      s.groups[id] = { name, pinned: false };
      s.members[tab] = id;
    } else if (target) { s.members[tab] = target; label = s.groups[target]?.name ?? name; }
    else { delete s.members[tab]; label = "its checkout"; }
    return dissolve(s);
  }, `Moved “${title}” to ${label}`);
}

// Your groups without tabs go, unless pinned.
export function dissolve(s) {
  const used = new Set(Object.values(s.members));
  for (const [id, g] of Object.entries(s.groups)) if (!g.pinned && !used.has(id)) delete s.groups[id];
  return s;
}

// Drop what no longer exists: spaces, tabs, and your empty unpinned groups.
export function pruneGroups() {
  const all = shared("tabs.groups");
  // Before the first layout read there are no spaces yet: never take that as "all gone".
  if (!all || !spaces().length) return;
  const live = new Map(spaces().map(s => [s.id, new Set(s.tabs.map(t => t.id))]));
  let changed = false;
  const next = {};
  for (const [space, raw] of Object.entries(all)) {
    const tabs = live.get(space);
    // A space on a machine that isn't reachable right now is kept as it was.
    if (!tabs) { if (machines().some(m => m.layout !== "ready")) next[space] = raw; else changed = true; continue; }
    const s = { ...empty(), ...raw, members: { ...raw.members }, groups: { ...raw.groups } };
    for (const [tab, id] of Object.entries(s.members)) if (!tabs.has(tab) || !s.groups[id]) { delete s.members[tab]; changed = true; }
    const n = Object.keys(s.groups).length;
    dissolve(s);
    if (Object.keys(s.groups).length !== n) changed = true;
    next[space] = s;
  }
  if (changed) setShared("tabs.groups", next);
}

// The space has pins you made: closing it should say they go with it.
export function hasPinnedGroups(space) {
  const s = groupState(space);
  return Object.values(s.groups).some(g => g.pinned) || Object.values(s.pins).some(p => !p.auto);
}

// The move-to-group picker: type to filter your groups, or to name a new one.
export class GroupPicker {
  constructor(p) {
    this.p = p;
    this.at = 0;
    this.input = InputState.new({ value: "", placeholder: p.view === "rename" ? "Group name" : `Move “${p.title}” to…` });
    if (p.view === "rename") this.input.set_value(p.name ?? "");
    this.input.on("change", (_e, c) => { this.at = 0; c.notify(); });
    this.input.on("submit", (_e, c) => this.choose(this.options()[this.at], c));
    this.input.focus();
  }
  close() { this.input.release(); closeOverlay(this.p.overlay ?? props().overlay); }
  options() {
    const p = this.p, q = this.input.value().trim();
    if (p.view === "rename") return [{ id: "rename", label: q ? `Rename to “${q}”` : "Type a name", name: q }];
    const s = groupState(p.space), mine = s.members[p.tab];
    const list = Object.entries(s.groups).filter(([id]) => id !== mine)
      .filter(([, g]) => g.name.toLowerCase().includes(q.toLowerCase()))
      .map(([id, g]) => ({ id, label: g.name, icon: "layers" }));
    const exact = Object.values(s.groups).some(g => g.name.toLowerCase() === q.toLowerCase());
    return [
      ...list,
      ...(q && !exact ? [{ id: "new", label: `New group “${q}”`, icon: "plus", name: q }] : []),
      ...(!q ? [{ id: "new", label: "New group", icon: "plus", name: "New group" }] : []),
      ...(mine ? [{ id: null, label: "Back to its checkout", icon: "git-branch" }] : []),
    ];
  }
  choose(o, cx) {
    if (!o) return;
    const p = this.p;
    if (o.id === "rename") {
      if (!o.name) return;
      updateGroups(p.space, s => { if (s.groups[p.group]) s.groups[p.group].name = o.name; return s; }, `Renamed to “${o.name}”`);
    } else moveTab(p.space, p.tab, o.id, o.name, p.title);
    this.close();
    cx?.notify();
  }
  render(t) {
    const opts = this.options();
    this.at = Math.min(this.at, Math.max(0, opts.length - 1));
    return v_flex().id("group-picker").size_full().p(6).gap(4).bg(t.popover).rounded(12).border(1).border_color(t.border).text_size(13).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") this.close();
        else if (e.key === "down" || e.key === "up") this.at = (this.at + (e.key === "down" ? 1 : opts.length - 1)) % Math.max(1, opts.length);
        else return;
        cx.stop_propagation(); cx.notify();
      })
      .child(Input.new(this.input).id("group-picker-input").h(32).w_full().px(10).rounded(8).border(1).border_color(t.input).bg(t.background).text_color(t.foreground))
      .child(v_flex().id("group-opts").flex_1().min_h(0).overflow_y_scroll().gap(4).children(opts.map((o, i) => h_flex().id(`group-opt-${i}`).h(30).px(8).gap(8).rounded(8).items_center().flex_none().cursor_pointer()
        .when(i === this.at, e => e.bg(t.selected)).hover(e => e.bg(t.hover))
        .on_click((_e, cx) => this.choose(o, cx))
        .when(Boolean(o.icon), e => e.child(icon(o.icon, 14).text_color(t.muted)))
        .child(div().flex_1().min_w(0).truncate().child(o.label)))));
  }
}
export const pickerHeight = (rows) => 6 + 32 + 4 + Math.max(1, rows) * 34 + 6;

export function openGroupPicker(space, tab, title) {
  const st = groupState(space), n = Object.keys(st.groups).length + 1 + (st.members[tab] ? 1 : 0);
  openOverlay({ mod: "daily-side", kind: "dialog", frame: "none", width: 320, height: pickerHeight(Math.min(n, 8)), props: { groupView: "picker", space, tab, title } });
}
export function openGroupRename(space, group, name) {
  openOverlay({ mod: "daily-side", kind: "dialog", frame: "none", width: 320, height: pickerHeight(1), props: { groupView: "rename", space, group, name } });
}
