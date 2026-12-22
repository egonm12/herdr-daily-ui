import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, checking, exec, focused, home, knownAgents, layout, layoutOptions, keys, nextCommand, notify, openOverlay, panes, props, run, setAgentOrder, setBadge, setShared, settings, shared, spaces, theme, window } from "herdr";
import { activeProfile, agentInProfile, assignNewSpace, cycleProfile, followShownSpace, hiddenNeeds, inProfile, profileName, profileOf, profileSettings, profiles, setProfile } from "./profile.js";
import { ProfileOverlay } from "./profile-ui.js";
import { ThemeSync } from "./theme.js";
import { NewSpaceDialog } from "./new-space.js";
import { reopenTab } from "./reopen.js";
import { SidebarMenu, closePane, confirmTabClose, icon, menuHeight } from "./menus.js";
import { SpaceList } from "./spaces.js";
import { color, hex, initials, markInk } from "./space-mark.js";
import { doneBadge, rowLook, statusChip } from "./status.js";
import { elsewhere, waitBadge, waitingByProfile, waitWords } from "./elsewhere.js";
import { GroupPicker, dissolve, groupState, isUserKey, moveTab, openGroupPicker, pruneGroups, relay, undoGroups, updateGroups, userKey } from "./groups.js";
import { AgentPulse, pulseOpen, togglePulse } from "./pulse.js";
import { panels, panelOpen, togglePanel, SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, rememberWidth, toggleSidebar, toggleSidebarHidden, TITLEBAR_GAP } from "./sidebar.js";
import { flag } from "./flags.js";
import { TabNames } from "./tab-names.js";

// A tab's own name, else its title without the program prefix ("Pi-Bolt - ") or a leading index ("1 · ").
const clean = (s) => [...new Set((s || "").replace(/^\s*\d+\s*[·.:]\s*/, "").split("›").map((x) => x.trim().replace(/^(Pi-Bolt|Pi Bolt|Bolt|Pi|Claude Code|Claude|Codex|Gemini|OpenCode)\s+[-–·:]\s+/i, "")).filter(Boolean))].join(" › ");
const needs = a => a.status === "blocked" || a.status === "done";
const mix = (a, b, w) => { const x = hex(a), y = hex(b); if (!x || !y) return a; return "#" + x.map((v, i) => Math.round(v * (1 - w) + y[i] * w).toString(16).padStart(2, "0")).join(""); };
// The theme's accent at a given alpha ("1f" = 12%), for selected rows; falls back to the theme's selection.
const accentWash = (t, a) => /^#[0-9a-f]{6}$/i.test(t.accent ?? "") ? t.accent + a : t.selected;
// A 3 px accent bar on a selected row's leading edge.
const accentBar = (t) => div().absolute().left(0).top(8).bottom(8).w(3).rounded_full().bg(t.accent);
const isDark = (t) => { const c = hex(t.chrome); return c ? (c[0] * 299 + c[1] * 587 + c[2] * 114) / 1000 < 128 : true; };
const mins = since => since ? `${Math.max(1, Math.floor((Date.now() - since) / 60000))}m` : "";
const age = list => {
  const a = list.find(x => x.status === "working");
  return a ? mins(a.since) : "";
};
const PEEK_GRACE = 350; // ms the peek waits for the pointer to reach the Agents section
const keycap = (s, mac = true, mod = mac ? "⌘" : "⌥") => h_flex().flex_none().px(4).h(18).items_center().rounded(4).border(1).border_color(theme().border).text_size(10).text_color(theme().dim).child(`${mod}${s}`);

export default class DailySide extends View {
  init(_p, cx) {
    const p = props();
    if (p?.newSpaceView) { this.newSpaceDialog = new NewSpaceDialog(p, cx); return; }
    if (p?.profileView) { this.profileOverlay = new ProfileOverlay(p, cx); return; }
    if (p?.menu) { this.menu = new SidebarMenu(p, cx); return; }
    if (p?.groupView) { this.groupPicker = new GroupPicker(p); return; }
    this.part = p?.part ?? "arc";
    this.live = !checking();
    this.worktrees = new Map();
    this.seenBlocks = new Map();
    this.seen = { id: null, at: 0, done: false };
    this.seenSpace = null;
    this.seenSpaceAt = 0;
    this.missing = new Map();
    this.recreating = new Set();
    this.showBlocked = new Set();
    this.groupCommandAt = shared("tabs.group-command")?.at ?? null;
    if (this.part === "profile-controller") {
      if (this.live) {
        this.themeSync = new ThemeSync();
        cx.timer.every(400, c => { if (!window()?.visible) return; this.syncProfile(); pruneGroups(); this.themeSync.sync(); this.trackMru(); this.trackSpaceMru(); this.trackAttention(c); });
        cx.spawn(async c => { for (;;) this.handleCommand(await nextCommand(), c); });
        this.tabNames = new TabNames();
        cx.timer.every(5000, c => this.tabNames.tick(c));
        cx.timer.every(1000, c => this.tabNames.requests(c));
      }
      return;
    }
    if (this.part !== "arc" && this.part !== "spaces") return;
    this.spaces = new SpaceList(cx, this.live);
    this.spaces.newLocalSpace = c => this.newSpace(c);
    this.pulse = new AgentPulse(this.live);
    this.peek = null;
    if (this.live) {
      this.refreshWorktrees(cx);
      cx.timer.every(1500, c => { this.refreshWorktrees(c); this.checkPinned(c); });
    }
  }
  handleCommand(c, cx) {
    const shown = spaces().find(s => s.active && inProfile(s));
    if (c === "cycle-profile") cycleProfile();
    else if (/^profile-[1-9]$/.test(c)) setProfile(profiles()[Number(c.at(-1)) - 1]?.id);
    else if (/^space-[1-9]$/.test(c) || c === "space-next" || c === "space-prev") {
      const list = spaces().filter(s => inProfile(s)), i = list.findIndex(s => s.id === shown?.id);
      const offset = c === "space-next" ? (i + 1) % list.length : c === "space-prev" ? (i < 0 ? list.length - 1 : (i - 1 + list.length) % list.length) : Number(c.at(-1)) - 1;
      if (list[offset]) run("space.select", { id: list[offset].id });
    } else if (c === "tab-next" || c === "tab-prev") {
      if (shown) run(c === "tab-next" ? "tab.next" : "tab.prev");
    } else if (c === "fold-group" || c === "fold-all" || c === "pin-group") {
      if (shown) relay(c, { space: shown.id });
    } else if (c === "move-to-group") {
      const tab = shown?.tabs.find(t => t.active);
      if (tab) openGroupPicker(shown.id, tab.id, this.tabInfo(tab, panes(), agents()).title);
    } else if (c === "undo-groups") undoGroups();
    else if (c === "new-space") this.newSpace(cx);
    else if (c === "new-tab") this.newTab(cx);
    else if (c === "reopen-tab") { if (!reopenTab(cx)) notify({ title: `No closed tab to reopen in ${profileName(activeProfile())}`, level: "info" }); }
    else if (c === "profiles") this.openProfiles();
    else if (c === "pick-profile") this.openProfilePicker();
    else if (c === "needed") this.goNeeded();
    else if (c === "toggle-sidebar") toggleSidebarHidden();
    else if (c === "toggle-agents") togglePulse();
    else if (c === "fold-sidebar") toggleSidebar();
    else if (c === "toggle-files" || c === "toggle-changes" || c === "toggle-branch" || c === "toggle-inbox" || c === "toggle-boards" || c === "toggle-session") this.togglePanel(c.slice(7));
    else if ((c === "open-capture" || c === "capture") && flag("inbox")) openOverlay({ mod: "daily-inbox", kind: "dialog", frame: "none", width: 520, props: { view: "capture" } });
    else if (c === "branch-full") {
      // The Branch panel publishes its PR; this works even while the panel is hidden.
      const pr = shared("branch.current");
      if (pr) run("tab.new", { mod: "daily-branch", name: `#${pr.number} ${pr.title}`.slice(0, 60), props: { view: "full", repo: pr.repo, pr: pr.number, folder: pr.folder, machine: pr.machine } });
    } else if (c === "toggle-spaces") {
      const node = findNode(layout(), SIDEBAR.id);
      if (node && (node.hidden || !expanded(node.size?.px ?? DEFAULT_SIDEBAR_WIDTH))) toggleSidebar();
      this.toggleSpaces();
    } else if (c === "close-pane") {
      closePane(focused()?.pane);
    } else if (c === "close-tab") {
      const tab = shown?.tabs.find(t => t.active);
      if (tab) confirmTabClose(tab.id, this.tabInfo(tab, panes(), agents()).title);
    }
    cx.notify();
  }
  syncProfile() {
    followShownSpace();
    const root = layout(), body = findNode(root, "work-body"), empty = findNode(root, "profile-empty");
    // Fallback for sidebar changes made elsewhere (a palette command): hideSidebar/showSidebar
    // already set the strip together with the sidebar.
    const gap = findNode(root, TITLEBAR_GAP.id), sidebar = findNode(root, SIDEBAR.id);
    if (gap && sidebar) {
      const needGap = (!!sidebar.hidden || !expanded(sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH)) && window()?.platform === "macos";
      if (needGap === !!gap.hidden) run(needGap ? "layout.show" : "layout.hide", { id: gap.id });
    }
    if (!body || !empty) return;
    const available = spaces().some(s => s.active && inProfile(s));
    if (available === !!body.hidden) run(available ? "layout.show" : "layout.hide", { id: body.id });
    if (available !== !!empty.hidden) run(available ? "layout.hide" : "layout.show", { id: empty.id });
  }
  openProfilePicker(anchor) {
    const count = profiles().length;
    if (count < 2) return this.openProfiles();
    const height = Math.min(440, 84 + 38 * count), zoom = settings().zoom || 1;
    openOverlay({ mod: "daily-side", kind: anchor ? "popup" : "dialog", frame: "none", width: 260, height,
      ...(anchor ? { at: { x: anchor.x, y: Math.max(8, anchor.y - (height + 5) * zoom) } } : {}),
      props: { profileView: "picker", profile: activeProfile() } });
  }
  close(cx) { return this.profileOverlay?.close?.(cx); }
  openProfiles() { openOverlay({ mod: "daily-side", kind: "window", key: "daily-profiles", frame: "none", width: 884, height: 696, props: { profileView: "settings", profile: activeProfile() } }); }
  newSpace(cx) {
    const profile = activeProfile(), config = profileSettings(profile), shown = spaces().find(s => s.active && inProfile(s));
    const machine = shown?.machine ?? "";
    let folder = config.newFolder || (shown ? focused()?.cwd : "") || undefined;
    if (!machine) {
      // Every local space gets a working directory chosen up front: typed or browsed.
      const at = folder && folder.startsWith(home() + "/") ? "~" + folder.slice(home().length) : folder;
      openOverlay({ mod: "daily-side", kind: "dialog", frame: "none", width: 520, height: 210, props: { newSpaceView: true, profile, folder: at ?? "" } });
      return;
    }
    cx.spawn(async () => {
      try {
        // Request the id from the app so an unrelated space created at the same time is never reassigned.
        const args = { focus: false, machine, ...(folder ? { folder } : {}) };
        const result = await exec("herdr-app", ["do", "space.new", JSON.stringify(args)], { timeout: 8000 });
        const reply = JSON.parse(result.stdout);
        if (!reply.space) throw Error(reply.error ?? "The app did not return a space.");
        assignNewSpace(reply.space, profile);
        setShared("profile.list-open", true);
        if (activeProfile() === profile) run("space.select", { id: reply.space });
      } catch (error) { notify({ title: "Could not create space", body: String(error.message ?? error), level: "error" }); }
    });
  }
  newTab(cx) {
    const shown = spaces().find(s => s.active && inProfile(s));
    if (!shown) return this.newSpace(cx);
    const agent = profileSettings().agent;
    if (!agent) { run("tab.new", { space: shown.id }); return; }
    cx.spawn(async () => {
      try {
        const program = (await knownAgents({ on: shown.machine })).find(p => p.installed && (p.key === agent || p.name === agent));
        if (!program) throw Error(`${agent} is not available on this machine. Choose another agent in Profiles.`);
        if (spaces().some(s => s.id === shown.id && s.active && inProfile(s))) run("tab.new", { space: shown.id, argv: program.run });
      } catch (error) { notify({ title: "Could not start agent", body: String(error.message ?? error), level: "error" }); }
    });
  }
  // Drag to reorder (spaces and tabs). One drag at a time: { kind, id, x, y, active, over }.
  // It starts on press and turns active after a few pixels, so a plain click still selects.
  press(kind, id, e) {
    this.suppressClick = false;
    this.drag = { kind, id, x: e.position?.x ?? 0, y: e.position?.y ?? 0, active: false, over: null };
  }
  dragging(kind) { return this.drag?.active && this.drag.kind === kind ? this.drag : null; }
  consumeClick() {
    if (!this.suppressClick) return false;
    this.suppressClick = false;
    return true;
  }
  dragMove(kind, id, e, cx) {
    const d = this.drag;
    if (!d || d.kind !== kind) return;
    if (e.pressed_button && e.pressed_button !== "left") { this.drag = null; cx.notify(); return; }
    let changed = false;
    if (!d.active && Math.hypot(e.position.x - d.x, e.position.y - d.y) > 4) { d.active = true; this.suppressClick = true; changed = true; }
    if (!d.active) return;
    if (d.over !== id) { d.over = id; changed = true; }
    if (changed) cx.notify();
  }
  dragLeave(kind, id, cx) {
    const d = this.drag;
    if (d?.active && d.kind === kind && d.over === id) { d.over = null; cx.notify(); }
  }
  // Tab and space drags follow the pointer from window events, so tracking continues outside the row.
  // dy is how far the row follows (layout px); shift is how many slots it would move, clamped to its peers.
  dragPeers(d) { return d.kind === "group" ? this.groupOrder ?? [] : d.kind === "tab" ? (this.tabOrder ?? []).filter(x => this.tabGroup(x) === this.tabGroup(d.id)) : (this.spaceOrder ?? []); }
  // A heading that takes the tab wins over a reorder preview.
  accepts(d) { return d.kind === "tab" && typeof d.over === "string" && d.over.startsWith("head:") && this.canDropOnGroup(d.id, d.over.slice(5)); }
  effShift(d) { return d.outside || this.accepts(d) ? 0 : d.shift ?? 0; }
  dragTrack(e) {
    const d = this.drag;
    if (!d || (d.kind !== "tab" && d.kind !== "space" && d.kind !== "group") || !e.position) return false;
    if (!d.active) {
      if (Math.hypot(e.position.x - d.x, e.position.y - d.y) <= 4) return false;
      d.active = true; d.dy = 0; d.shift = 0; this.suppressClick = true;
    }
    const size = this.rootSize, at = e.local_position;
    d.outside = Boolean(size && at && (at.x < 0 || at.y < 0 || at.x > size.width || at.y > size.height));
    if (d.kind === "group") { this.trackGroup(d, (e.position.y - d.y) / (settings().zoom || 1)); return true; }
    const slot = d.kind === "tab" ? 35 : 33, peers = this.dragPeers(d), i = peers.indexOf(d.id);
    d.dy = (e.position.y - d.y) / (settings().zoom || 1);
    let shift = i < 0 ? 0 : Math.max(-i, Math.min(peers.length - 1 - i, Math.round(d.dy / slot)));
    // A space can only land where dropIndex allows (same machine, worktree nesting): fall back toward the start.
    if (d.kind === "space" && shift !== d.raw) {
      while (shift !== 0 && this.spaces.dropIndex(d.id, peers[i + shift], spaces()) === null) shift -= Math.sign(shift);
      d.raw = shift;
    } else if (d.kind === "space") shift = d.shift;
    d.shift = shift;
    return true;
  }
  // Where a row sits while a drag is active or settling: { top, ms, lifted }.
  // The dragged row follows the pointer with no transition; the rows it passes slide one slot.
  dragOffset(kind, id) {
    const slot = kind === "tab" ? 35 : 33, d = this.dragging(kind), s = !d && this.settle?.kind === kind ? this.settle : null;
    const src = d ? d.id : s?.id, snap = kind === "tab" ? this.snapTab : this.snapSpace;
    // Right after a drop lands, snap is set: the rows are already in their new order, so their
    // preview offsets must vanish at once instead of sliding back over the new layout.
    if (!src) return { top: 0, ms: snap ? 0 : 160, lifted: false };
    const peers = d ? this.dragPeers(d) : s.peers, k = d ? this.effShift(d) : s.shift;
    if (id === src) return { top: d ? d.dy ?? 0 : k * slot, ms: d || snap ? 0 : 160, lifted: true };
    const i = peers.indexOf(src), j = peers.indexOf(id);
    let top = 0;
    if (i >= 0 && j >= 0) { if (k > 0 && j > i && j <= i + k) top = -slot; else if (k < 0 && j < i && j >= i + k) top = slot; }
    return { top, ms: snap ? 0 : 160, lifted: false };
  }
  // Group blocks have different heights (heading plus visible rows), so the target comes from the real
  // layout: the block passes a neighbour once its leading edge crosses that neighbour's midpoint.
  groupTops() {
    const order = this.groupOrder ?? [], h = k => this.groupH?.get(k) ?? 27, ys = [];
    let y = 0;
    for (const k of order) { ys.push(y); y += h(k) + 1; }
    return { order, h, ys, total: y - 1 };
  }
  trackGroup(d, raw) {
    const { order, h, ys, total } = this.groupTops(), i = order.indexOf(d.id);
    if (i < 0) { d.dy = raw; d.shift = 0; return; }
    const hi = h(d.id), yi = ys[i];
    d.dy = Math.max(-yi, Math.min(total - yi - hi, raw));
    let t = i;
    if (d.dy > 0) { for (let j = i + 1; j < order.length && yi + hi + d.dy > ys[j] + h(order[j]) / 2; j++) t = j; }
    else if (d.dy < 0) { for (let j = i - 1; j >= 0 && yi + d.dy < ys[j] + h(order[j]) / 2; j--) t = j; }
    d.shift = t - i;
  }
  // Offset of a group block while a group drag is active or settling: { top, ms, lifted }.
  groupOffset(key) {
    const d = this.dragging("group"), s = !d && this.settle?.kind === "group" ? this.settle : null, src = d ? d.id : s?.id;
    if (!src) return { top: 0, ms: this.snapGroup ? 0 : 160, lifted: false };
    const { h } = this.groupTops(), order = d ? this.groupOrder ?? [] : s.peers, k = d ? this.effShift(d) : s.shift;
    const i = order.indexOf(src), j = order.indexOf(key), hi = h(src) + 1;
    if (key === src) {
      let drop = 0;
      if (k > 0) for (let n = i + 1; n <= i + k; n++) drop += h(order[n]) + 1;
      else if (k < 0) for (let n = i + k; n < i; n++) drop -= h(order[n]) + 1;
      return { top: d ? d.dy ?? 0 : drop, ms: d || this.snapGroup ? 0 : 160, lifted: true };
    }
    let top = 0;
    if (i >= 0 && j >= 0) { if (k > 0 && j > i && j <= i + k) top = -hi; else if (k < 0 && j < i && j >= i + k) top = hi; }
    return { top, ms: this.snapGroup ? 0 : 160, lifted: false };
  }
  orderOf(kind) { return (kind === "tab" ? this.tabOrder : kind === "space" ? this.spaceOrder : this.groupOrder) ?? []; }
  // After a drop the preview offsets stay until the new order arrives (or ttl runs out), so rows never snap back.
  settleDrag(d, shift, ttl, cx) {
    const s = { kind: d.kind, id: d.id, shift, peers: this.dragPeers(d), order: this.orderOf(d.kind).join() };
    // A group move arrives as several tab moves: wait for the final order, not the first change.
    if (d.kind === "group" && shift) {
      const next = this.orderOf("group").slice(), i = next.indexOf(d.id);
      if (i >= 0) { next.splice(i, 1); next.splice(i + shift, 0, d.id); s.expect = next.join(); }
    }
    this.settle = s;
    cx.timer.after(ttl, c => { if (this.settle === s) { this.settle = null; c.notify(); } });
  }
  // Called while rows are built: once the order differs from the drop, clear the offsets on a render without transitions.
  checkSettle(kind) {
    const s = this.settle, had = s?.kind === kind;
    const now = had ? this.orderOf(kind).join() : null;
    if (had && (s.expect ? now === s.expect : s.order !== now)) this.settle = null;
    if (kind === "tab") this.snapTab = had; else if (kind === "space") this.snapSpace = had; else this.snapGroup = had;
  }
  // Release: a reorder runs with the previewed slot, a heading takes the tab, anywhere outside the sidebar cancels.
  dragEnd(e, cx) {
    const d = this.drag;
    if (d?.active && e) this.dragTrack(e);
    this.drag = null;
    if (!d) return;
    if (d.active) cx.timer.after(150, () => { this.suppressClick = false; });
    if (d.active && d.kind === "group") {
      const order = this.groupOrder ?? [], k = this.effShift(d), target = order[order.indexOf(d.id) + k];
      if (k && target) { this.settleDrag(d, k, 1500, cx); this.moveGroup(d.id, target); }
    } else if (d.active && d.kind === "tab") {
      if (this.accepts(d)) { this.dropOnGroup(d.id, d.over.slice(5)); this.settleDrag(d, 0, 300, cx); }
      else {
        const k = this.effShift(d), peers = this.dragPeers(d), target = peers[peers.indexOf(d.id) + k], to = this.tabIndex?.get(target);
        if (k && to !== undefined) { this.settleDrag(d, k, 1500, cx); run("tab.move", { id: d.id, index: to + 1 }); }
      }
    } else if (d.active && d.kind === "space") {
      const k = this.effShift(d), peers = this.dragPeers(d), target = peers[peers.indexOf(d.id) + k];
      const index = k && target ? this.spaces.dropIndex(d.id, target, spaces()) : null;
      if (index !== null) { this.settleDrag(d, k, 1500, cx); run("space.move", { id: d.id, index }); }
    }
    cx.notify();
  }
  // Move a checkout group before or after another by moving its tabs, so the order is the space's own.
  // Groups show in the order of their first tab; tabs without a checkout stay last.
  moveGroup(from, to) {
    const order = [...(this.groupTabs?.keys() ?? [])];
    const i = order.indexOf(from), j = order.indexOf(to);
    if (i < 0 || j < 0 || i === j) return;
    order.splice(i, 1);
    order.splice(order.indexOf(to) + (i < j ? 1 : 0), 0, from);
    // A pinned group without tabs has no tab to carry its place, so the place is stored per space.
    for (const key of this.closedKeys ?? []) localStorage.setItem(`daily-side.closed.${this.closedSpace}.${key}`, String(order.indexOf(key)));
    const seq = [...order.flatMap(key => this.groupTabs.get(key)), ...(this.otherTabs ?? [])];
    seq.forEach((id, n) => run("tab.move", { id, index: n + 1 }));
  }
  // Whether this heading's group is the one being dragged.
  groupDrop(key) {
    const d = this.dragging("group");
    return d ? { source: d.id === key } : null;
  }
  // Dropping a tab on a heading: one of your groups takes it; its own checkout takes it back.
  canDropOnGroup(tab, key) {
    if (this.tabKeys?.get(tab) === key) return false;
    return isUserKey(key) || (this.tabRoot?.get(tab) === key && isUserKey(this.tabKeys?.get(tab)));
  }
  dropOnGroup(tab, key) {
    const space = spaces().find(s => s.tabs.some(t => t.id === tab));
    if (!space || !this.canDropOnGroup(tab, key)) return;
    const info = this.tabInfo(space.tabs.find(t => t.id === tab), panes(), agents());
    if (isUserKey(key)) moveTab(space.id, tab, key.slice(2), this.groupMeta?.get(key)?.label, info.title);
    else moveTab(space.id, tab, null, null, info.title);
  }
  tabGroup(id) { return `${this.tabKeys?.get(id) ?? ""}|${this.pinnedSet?.has(id) ? "p" : ""}`; }
  // Feedback for a row while a drag is active: { source, valid, dim, line: "top" | "bottom" | null }.
  dragState(kind, id, index, valid) {
    const d = this.dragging(kind);
    if (!d) return null;
    if (d.id === id) return { source: true, valid: false, dim: false, line: null };
    const ok = valid(d.id, id);
    const from = kind === "space" ? d.index : this.tabIndex?.get(d.id);
    return { source: false, valid: ok, dim: !ok, line: ok && d.over === id ? (from < index ? "bottom" : "top") : null };
  }
  toggleSpaces() {
    setShared("profile.list-open", !this.listOpen());
  }
  listOpen() { return shared("profile.list-open") ?? localStorage.getItem("daily-side.list") === "true"; }
  trackMru() {
    const s = spaces().find(x => x.active && inProfile(x)), id = s?.tabs.find(t => t.active)?.id ?? null, now = Date.now();
    if (id !== this.seen.id) { this.seen = { id, at: now, done: false }; return; }
    if (!id || this.seen.done || now - this.seen.at < 1000) return;
    this.seen.done = true;
    const alive = new Set(spaces().flatMap(x => x.tabs.map(t => t.id))), old = shared("tabs.mru") ?? [];
    const next = [id, ...old.filter(x => x !== id && alive.has(x))].slice(0, 50);
    if (next.some((x,i) => x !== old[i]) || next.length !== old.length) setShared("tabs.mru", next);
  }
  trackSpaceMru() {
    const s = spaces().find(x => x.active && inProfile(x)), now = Date.now();
    if (s?.id !== this.seenSpace) { this.seenSpace = s?.id ?? null; this.seenSpaceAt = now; return; }
    if (!s || now - this.seenSpaceAt < 1000 || this.spaceRecorded === s.id) return;
    this.spaceRecorded = s.id;
    const alive = new Set(spaces().map(x => x.id)), old = shared("spaces.mru") ?? [];
    const next = [s.id, ...old.filter(x => x !== s.id && alive.has(x))].slice(0, 50);
    if (next.some((x,i) => x !== old[i]) || next.length !== old.length) setShared("spaces.mru", next);
  }
  trackAttention(cx) {
    const list = agents(), blocked = new Map(list.filter(a => a.status === "blocked").map(a => [a.address, a.since]));
    let changed = false;
    for (const [address, since] of this.seenBlocks) {
      if (!blocked.has(address) || blocked.get(address) !== since) { this.seenBlocks.delete(address); changed = true; }
    }
    const agent = window()?.visible !== false && list.find(a => a.focused && a.status === "blocked");
    const now = Date.now();
    if (!agent || this.seeingBlock?.address !== agent.address || this.seeingBlock.since !== agent.since) {
      this.seeingBlock = agent ? { address: agent.address, since: agent.since, at: now } : null;
    } else if (!this.seenBlocks.has(agent.address) && now - this.seeingBlock.at >= 1000) {
      this.seenBlocks.set(agent.address, agent.since);
      changed = true;
    }
    if (changed) { setShared("profile.seen-blocks", Object.fromEntries(this.seenBlocks)); cx.notify(); }
  }
  needs(a) { return needs(a) && !(a.status === "blocked" && (shared("profile.seen-blocks") ?? {})[a.address] === a.since); }
  goNeeded() {
    const list = agents().filter(a => !a.focused && agentInProfile(a) && this.needs(a)).sort((a,b) => (a.status === "done") - (b.status === "done") || (a.since ?? Infinity) - (b.since ?? Infinity));
    if (list[0]) return run("pane.focus", { terminal: list[0].address });
    // Nothing here: fall through to another profile, blocked before done, oldest first.
    const w = elsewhere(agents()), next = w.find(x => x.blocked.length)?.blocked[0] ?? w[0]?.done[0];
    if (!next) return notify({ title: "Nothing needs you" });
    setProfile(profileOf(spaces().find(s => s.id === next.space)), true);
    run("pane.focus", { terminal: next.address });
  }
  tabInfo(tab, ps, ag) {
    const mine = ps.filter(p => p.tab === tab.id), lead = mine.find(p => p.program?.agent) ?? mine.find(p => p.focused) ?? mine[0];
    const program = ag.find(a => a.tab === tab.id)?.program ?? lead?.program;
    return { program, title: tab.named ? clean(tab.name) || tab.name : clean(lead?.name) || clean(lead?.title) || program?.name || clean(tab.name) || tab.name };
  }
  // Folded rail: one icon tile per tab, status as a corner dot, the title in the tooltip.
  railTab(t, tab, info, agentsHere) {
    const on = tab.active;
    const blocked = agentsHere.some(a => a.status === "blocked" && this.needs(a));
    const stat = blocked ? "blocked" : agentsHere.some(a => a.status === "done") ? "done" : agentsHere.some(a => a.status === "working") ? "working" : null;
    const dot = { blocked: t.blocked, done: t.done, working: t.working }[stat];
    const label = `${info.title}${blocked ? " · Needs you" : stat === "done" ? " · Done" : stat === "working" ? " · Working" : ""}`;
    return h_flex().id(`rail-tab-${tab.id}`).size(32).flex_none().items_center().justify_center().rounded(8).relative().cursor_pointer()
      .when(on, e => e.bg(accentWash(t, "24")).border(1).border_color(accentWash(t, "66"))).hover(e => e.bg(t.hover))
      .tooltip(label).accessibility_label(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down("right", (_e,cx) => { cx.stop_propagation(); openOverlay({ mod:"daily-side", kind:"popup", width:200, height:menuHeight({menu:"tab",tab:tab.id}), props:{menu:"tab",tab:tab.id,title:info.title} }); })
      .on_click(() => run("tab.select", { id: tab.id }))
      .child(info.program?.icon ? (info.program.tint ? svg(info.program.icon).size(16).flex_none().text_color(on ? t.foreground : t.muted) : image(info.program.icon).size(16).flex_none()) : icon("terminal",16))
      .when(Boolean(dot), e => e.child(div().absolute().top(3).right(3).size(7).rounded_full().bg(dot)
        .when(stat === "working", d => d.loop("opacity", { from: 0.35, to: 1, period: 1200 }))));
  }
  tabRow(t, tab, info, agentsHere) {
    const on = tab.active, status = tab.status;
    const blocked = agentsHere.some(a => a.status === "blocked" && this.needs(a));
    const done = !blocked && agentsHere.some(a => a.status === "done");
    const working = !blocked && !done && agentsHere.some(a => a.status === "working");
    const since = working ? agentsHere.find(a => a.status === "working")?.since ?? null : null;
    const elapsed = working ? mins(since) : "";
    const idle = !blocked && !done && !working && agentsHere.length > 0;
    const stat = blocked ? "blocked" : done ? "done" : working ? "working" : idle ? "idle" : null;
    // A split tab can run several agents: count the ones with a pane here, helpers left out.
    const paneIds = new Set(panes().filter(p => p.tab === tab.id).map(p => p.pane));
    const inTab = agentsHere.filter(a => paneIds.has(a.pane));
    const several = inTab.length > 1;
    const word = a => a.status === "blocked" && this.needs(a) ? "needs you" : a.status === "blocked" ? "idle" : a.status;
    const tally = several ? Object.entries(inTab.reduce((m, a) => (m[word(a)] = (m[word(a)] ?? 0) + 1, m), {})).map(([w, n]) => `${n} ${w}`).join(", ") : "";
    const ds = this.dragState("tab", tab.id, this.tabIndex?.get(tab.id) ?? 0, (from, to) => this.tabGroup(from) === this.tabGroup(to));
        const off = this.dragOffset("tab", tab.id);
    return rowLook(h_flex().id(`tab-${tab.id}`).h(34).flex_none().min_w(0).items_center().px(8).rounded(8).relative()
      .top(off.top).transition("top", { duration: off.ms, easing: "ease-out" })
      .when(off.lifted, e => e.bg(t.raised).shadow_md())
      .when(ds?.dim, e => e.opacity(0.4))
      .hover(e => e.bg(t.hover).text_color(t.foreground)), t, { selected: on, blocked })
      .text_color(on ? t.foreground : t.muted).cursor_pointer().when(on, e => e.child(accentBar(t)))
      .on_hover((hovered, cx) => {
        if (hovered) this.hoveredTab = tab.id;
        else { if (this.hoveredTab === tab.id) this.hoveredTab = null; this.dragLeave("tab", tab.id, cx); }
        cx.notify();
      })
      .when(ds && !ds.source, e => ds.valid ? e.cursor_grabbing() : e.cursor_no_drop())
      .on_mouse_down("right", (_e,cx) => { cx.stop_propagation(); openOverlay({ mod:"daily-side", kind:"popup", width:200, height:menuHeight({menu:"tab",tab:tab.id}), props:{menu:"tab",tab:tab.id,title:info.title} }); })
      .child(h_flex().id(`select-tab-${tab.id}`).flex_1().min_w(0).h_full().items_center().gap(8)
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.press("tab", tab.id, e); }).on_click(() => { if (!this.consumeClick()) run("tab.select", { id: tab.id }); })
        .child(info.program?.icon ? (info.program.tint ? svg(info.program.icon).size(16).flex_none().text_color(t.foreground) : image(info.program.icon).size(16).flex_none()) : icon("terminal",16))
        .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(status === "idle" && !on ? t.dim : on || status === "done" ? t.foreground : t.muted).when(on || status === "done", e => e.font_medium()).child(info.title))
        // The wrapper stays rendered so the chip fades in when a status appears (a transition needs a stable element).
        .child(div().id(`tab-status-${tab.id}`).flex_none().opacity(stat ? 1 : 0).transition("opacity", { duration: 180, easing: "ease-out" })
          .when(Boolean(stat), e => e
            .accessibility_label(working ? (elapsed ? `Working, ${elapsed} elapsed` : "Working") : blocked ? "Needs you" : idle ? "Agent idle" : "Done").tooltip(idle ? "Agent idle, waiting for you to type" : working ? "Agent working" : blocked ? "Agent needs your answer" : "Agent finished")
            .child(statusChip(t, stat, { since }))))
        .when(several, e => e.child(h_flex().id(`tab-agents-${tab.id}`).flex_none().h(16).min_w(16).px(4).items_center().justify_center().rounded_full()
          .bg(t.hover).text_size(10).font_semibold().text_color(on ? t.foreground : t.muted)
          .tooltip(`${inTab.length} agents in this tab: ${tally}`).accessibility_label(`${inTab.length} agents: ${tally}`)
          .child(String(inTab.length)))))
      // The close button is always rendered: its slot grows from 0 to 30 (8 of gap plus the 22 button) and fades,
      // so hovering never makes the row jump. Easing out on enter, in on leave.
      .child(this.hoverReveal(`close-slot-${tab.id}`, this.hoveredTab === tab.id, 30, 150,
        h_flex().id(`close-tab-${tab.id}`).size(22).ml(8).flex_none().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover(e => e.bg(t.selected).text_color(t.foreground)).tooltip("Close tab")
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => confirmTabClose(tab.id, info.title))
          .child(icon("x", 13))));
  }
  // A slot that stays rendered and animates between width 0 and `w` with its content fading, for hover reveals.
  // Unclicked when closed: the content is clipped to zero width, so it cannot be hit.
  hoverReveal(id, on, w, ms, child) {
    return h_flex().id(id).flex_none().h_full().items_center().overflow_hidden().w(on ? w : 0).opacity(on ? 1 : 0)
      .transition("width", { duration: ms, easing: on ? "ease-out" : "ease-in" })
      .transition("opacity", { duration: ms, easing: on ? "ease-out" : "ease-in" })
      .child(child);
  }
  // Tab groups: folds are this window's, kept in localStorage per space and group.
  foldKey(space, key) { return `daily-side.fold.${space}.${key}`; }
  folded(space, key) {
    const k = this.foldKey(space, key);
    this.folds ??= new Map();
    if (!this.folds.has(k)) this.folds.set(k, localStorage.getItem(k) === "1");
    return this.folds.get(k);
  }
  setFold(space, key, on) {
    const k = this.foldKey(space, key);
    (this.folds ??= new Map()).set(k, on);
    if (on) localStorage.setItem(k, "1"); else localStorage.removeItem(k);
    if (!on) this.showBlocked.delete(key);
  }
  activeGroupKey(space) {
    const tab = spaces().find(s => s.id === space)?.tabs.find(t => t.active);
    return tab ? this.tabKeys?.get(tab.id) : undefined;
  }
  // Commands relayed from the palette, keys and menus (see groups.js).
  groupCommand(c, args, cx) {
    const space = args.space ?? spaces().find(s => s.active)?.id;
    if (!space) return;
    const key = args.key ?? this.activeGroupKey(space);
    if (c === "fold" || c === "fold-group") {
      if (key && this.groupTabs?.get(key)?.length) this.setFold(space, key, !this.folded(space, key));
    } else if (c === "fold-all") {
      const keys = [...(this.groupTabs ?? new Map())].filter(([, ids]) => ids.length).map(([k]) => k);
      const all = keys.length > 0 && keys.every(k => this.folded(space, k));
      keys.forEach(k => this.setFold(space, k, !all));
    } else if (c === "pin" || c === "pin-group") {
      if (key) this.setPin(space, key, c === "pin" ? args.pinned : !this.groupMeta?.get(key)?.pinned);
    } else if (c === "new-in") {
      if (key) this.newIn(space, key, cx);
    } else if (c === "recreate") {
      if (key) this.recreate(space, key, cx);
    }
    cx.notify();
  }
  setPin(space, key, pinned) {
    const meta = this.groupMeta?.get(key);
    if (!meta) return;
    const label = meta.label;
    updateGroups(space, s => {
      if (isUserKey(key)) {
        const g = s.groups[key.slice(2)];
        if (g) g.pinned = pinned;
        return pinned ? s : dissolve(s);
      }
      if (pinned) { s.pins[key] = { label, linked: meta.linked ?? null, main: meta.main ?? null }; s.unpinned = s.unpinned.filter(k => k !== key); }
      else { delete s.pins[key]; if (meta.linked === false && !s.unpinned.includes(key)) s.unpinned.push(key); }
      return s;
    }, pinned ? `Pinned “${label}”` : `Unpinned “${label}”${meta.closed ? ". It had no tabs, so it's gone" : ""}`);
    if (!pinned) this.missing.delete(key);
  }
  // A new tab in a group: a checkout's opens in its folder; one of yours opens beside its first tab and joins it.
  newIn(space, key, cx) {
    const meta = this.groupMeta?.get(key);
    if (meta?.closed) this.reopenMain = { space, root: key, index: this.groupIndex?.get(key) ?? 0 };
    if (!isUserKey(key)) { run("tab.new", { space, folder: key }); return; }
    const first = this.groupTabs?.get(key)?.[0], ps = panes();
    const cwd = (first && ps.find(p => p.tab === first && p.cwd)?.cwd) ?? focused()?.cwd;
    cx.spawn(async () => {
      try {
        const out = await exec("herdr-app", ["do", "tab.new", JSON.stringify({ space, ...(cwd ? { folder: cwd } : {}) })], { timeout: 8000 });
        const reply = JSON.parse(out.stdout);
        if (!reply.tab) throw Error(reply.error ?? "The app did not return a tab.");
        updateGroups(space, s => { if (s.groups[key.slice(2)]) s.members[reply.tab] = key.slice(2); return s; });
      } catch (error) { notify({ title: "Could not open a tab", body: String(error.message ?? error), level: "error" }); }
    });
  }
  // Pinned worktrees without tabs: is the folder still there, and its branch?
  checkPinned(cx) {
    const shown = spaces().find(s => s.active);
    if (!shown || this.checkingPinned || window()?.visible === false) return;
    const now = Date.now();
    const due = [...(this.groupMeta ?? new Map())].filter(([key, g]) => g.closed && !isUserKey(key) && g.linked === true && !this.recreating.has(key) && (this.missing.get(key)?.expires ?? 0) <= now);
    if (!due.length) return;
    this.checkingPinned = true;
    cx.spawn(async c => {
      try {
        for (const [key, g] of due) {
          let missing = false, branchGone = false;
          try {
            missing = (await exec("test", ["-d", key], { on: shown.machine, timeout: 3000 })).code !== 0;
            if (missing && g.main) branchGone = (await exec("git", ["-C", g.main, "show-ref", "--verify", "--quiet", `refs/heads/${g.label}`], { on: shown.machine, timeout: 3000 })).code !== 0;
          } catch { /* Machine unreachable: leave it as it was. */ }
          this.missing.set(key, { missing, branchGone, expires: Date.now() + 30_000 });
        }
      } finally { this.checkingPinned = false; c.notify(); }
    });
  }
  recreate(space, key, cx) {
    const g = this.groupMeta?.get(key), machine = spaces().find(s => s.id === space)?.machine;
    if (!g?.main) return notify({ title: "Could not recreate worktree", body: "The main checkout for this worktree is unknown.", level: "error" });
    this.recreating.add(key);
    cx.spawn(async c => {
      try {
        const out = await exec("git", ["-C", g.main, "worktree", "add", key, g.label], { on: machine, timeout: 60_000 });
        if (out.code !== 0) throw Error((out.stderr || out.stdout).trim() || `git exited with ${out.code}`);
        this.missing.delete(key);
        this.reopenMain = { space, root: key, index: this.groupIndex?.get(key) ?? 0 };
        run("tab.new", { space, folder: key });
        notify({ title: `Recreated “${g.label}”`, timeout: 3000 });
      } catch (error) {
        notify({ title: "Could not recreate worktree", body: String(error.message ?? error), level: "error" });
      } finally { this.recreating.delete(key); c.notify(); }
    });
  }
  worktreeKey(machine, cwd) { return JSON.stringify([machine ?? null, cwd]); }
  refreshWorktrees(cx) {
    if (this.scanningWorktrees || window()?.visible === false) return;
    const shown = spaces().find(s => s.active);
    if (!shown) return;
    const ids = new Set(shown.tabs.map(tab => tab.id)), now = Date.now();
    const folders = [...new Set(panes().filter(p => ids.has(p.tab) && p.cwd).map(p => p.cwd))];
    const missing = folders.filter(cwd => (this.worktrees.get(this.worktreeKey(shown.machine, cwd))?.expires ?? 0) <= now).slice(0, 4);
    if (!missing.length) return;
    this.scanningWorktrees = true;
    cx.spawn(async cx => {
      try {
        await Promise.all(missing.map(async cwd => {
          let root = null, linked = null, main = null;
          try {
            const [out, common] = await Promise.all([
              exec("git", ["rev-parse", "--show-toplevel"], { cwd, on: shown.machine, timeout: 3000 }),
              exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on: shown.machine, timeout: 3000 }),
            ]);
            if (out.code === 0) root = out.stdout.trimEnd() || null;
            if (root && common.code === 0) linked = common.stdout.trimEnd().replace(/\\/g, "/") !== `${root.replace(/\\/g, "/")}/.git`;
            if (linked) {
              const list = await exec("git", ["worktree", "list", "--porcelain"], { cwd, on: shown.machine, timeout: 3000 });
              const first = list.code === 0 ? list.stdout.split(/\r?\n\r?\n/)[0].split(/\r?\n/) : [];
              if (!first.includes("bare") && !first.some(line => line.startsWith("prunable"))) main = first.find(line => line.startsWith("worktree "))?.slice(9) || null;
            }
          } catch { /* Missing git, unavailable machine, or folder moved. */ }
          this.worktrees.set(this.worktreeKey(shown.machine, cwd), { root, linked, main, expires: Date.now() + 60_000 });
        }));
        while (this.worktrees.size > Math.max(256, folders.length * 2)) this.worktrees.delete(this.worktrees.keys().next().value);
      } finally {
        this.scanningWorktrees = false;
        cx.notify();
      }
    });
  }
  workspace(shown, ps) {
    const tab = shown?.tabs.find(t => t.active);
    const pane = ps.find(p => p.tab === tab?.id && p.focused && p.cwd) ?? ps.find(p => p.tab === tab?.id && p.cwd);
    const cwd = pane?.cwd ?? shown?.folder;
    const root = cwd && this.worktrees.get(this.worktreeKey(shown?.machine, cwd))?.root;
    const [branch, location] = [pane?.branch, root || cwd];
    return { label: branch || location?.split(/[/\\]/).filter(Boolean).at(-1) || location || "Jump to…", detail: [location, branch].filter(Boolean).join(" · "), branch };
  }
  commandField(t, address, well, wellHover) {
    return h_flex().id("arc-cmd").mt(5).h(34).flex_none().items_center().gap(8).px(10).rounded(8).bg(well).text_color(t.muted)
      .hover(e => e.bg(wellHover)).cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.palette"))
      .child(icon("search", 14))
      .tooltip(address.detail ? `${address.detail} · Open command palette` : "Open command palette")
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child("Run a command…"))
      .when(Boolean(address.branch), e => e.child(h_flex().flex_none().max_w(120).gap(4).items_center().text_size(11).text_color(t.muted)
        .child(icon("git-branch", 12)).child(div().min_w(0).truncate().child(address.branch))))
      .child(div().flex_none().text_size(11).text_color(t.dim).child("⇧⌘P"));
  }
  togglePanel(id) { togglePanel(id); }
  // Arc's favourites: shortcuts for the panels around the terminals.
  favorites(t, well, wellHover, narrow = false) {
    const root = layout(), skillshare = findNode(root, "skillshare-panel");
    const badge = shared("boards.profile-needs");
    const needs = badge?.profile === activeProfile() ? badge.count : 0;
    const inbox = shared("inbox.summary") ?? { needs: 0, working: 0 };
    // Equal columns from the row's width, so a wrapped row lines up from the left.
    // At most two rows: panels that don't fit move into the More menu.
    const list = panels(), inner = (this.favWidth ?? 0) - 6, count = list.length + 1, cols = Math.max(1, Math.min(count, Math.floor((inner + 4) / 56)));
    this.tileWidth = inner > 0 ? Math.floor((inner - 4 * (cols - 1)) / cols) : null;
    const fit = narrow || !this.tileWidth || count <= 2 * cols ? list.length : Math.max(0, 2 * cols - 1);
    const shown = list.slice(0, fit), extra = list.slice(fit);
    const moreOn = Boolean(skillshare && !skillshare.hidden) || extra.some(p => panelOpen(p.id, root));
    const moreBadge = extra.some(p => p.id === "boards") ? needs : 0;
    const moreProps = { menu: "more", panels: extra.map(p => p.id) };
    return (narrow ? v_flex().items_center().p(2).gap(2) : h_flex().id("fav-row").flex_wrap().mt(5).mb(6).p(3).gap(4)
      .on_size_change((size, cx) => { const w = size.width / (settings().zoom || 1); if (Math.abs(w - (this.favWidth ?? 0)) >= 1) { this.favWidth = w; cx.notify(); } })).rounded(8).bg(well).flex_none()
      .when(narrow, e => e.child(this.tile(t, "fav-search", "search", "Run a command · ⇧⌘P", false, wellHover, () => run("app.palette"), 0, true)))
      .children(shown.map(p => this.tile(t, `fav-${p.id}`, p.glyph, `${p.label} · ${p.key}`, panelOpen(p.id, root), wellHover, () => this.togglePanel(p.id), p.id === "boards" ? needs : p.id === "inbox" ? inbox.needs : 0, narrow)))
      .child(this.tile(t, "fav-more", "more", "More panels and settings", moreOn, wellHover, () => openOverlay({ mod: "daily-side", kind: "popup", width: 220, height: menuHeight(moreProps), props: moreProps }), moreBadge, narrow));
  }
  tile(t, id, glyph, label, on, wellHover, action, badge = 0, narrow = false) {
    const working = glyph === "inbox" ? (shared("inbox.summary")?.working ?? 0) : 0;
    const hint = working > 0 ? `${label}\n${working} ${working === 1 ? "item" : "items"} processing` : label;
    return v_flex().id(id).when(narrow, e => e.size(32).flex_none()).when(!narrow, e => (this.tileWidth ? e.w(this.tileWidth).flex_none() : e.flex_1().min_w(52)).h(44).gap(2)).items_center().justify_center().rounded(6).relative()
      .when(on, e => e.bg(wellHover).border(1).border_color(t.border)).text_color(on ? t.foreground : t.muted)
      .hover(e => e.bg(wellHover).text_color(t.foreground)).cursor_pointer().tooltip(hint)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action)
      .child(glyph === "more" ? svg("mods/daily-side/more.svg").size(16).flex_none() : glyph === "inbox"
        ? div().size(16).flex_none().relative().child(svg("mods/daily-side/inbox.svg").size(16))
          .when(working > 0, e => e.child(div().id("inbox-activity").absolute().bottom(0).right(0).size(7)
            .rounded_full().bg(t.working).loop("opacity", { from: 0.45, to: 1, period: 1600 })))
        : icon(glyph, 16))
      .when(!narrow, e => e.child(div().text_size(10).font_medium().child(label.split(" · ")[0].replace("More panels and settings", "More"))))
      .when(badge > 0 && narrow, e => e.child(div().absolute().top(3).right(3).size(7).rounded_full().bg(t.blocked)))
      .when(badge > 0 && !narrow, e => e.child(h_flex().absolute().top(4).right(6).h(16).min_w(16).px(4).rounded(8).items_center().justify_center().bg(t.blocked).text_color(t.background).text_size(10).font_semibold().child(String(badge))));
  }
  tabRows(t, shown, ps, ag, narrow = false) {
    const tabs = shown?.tabs ?? [], pinned = new Set(shared("tabs.pinned") ?? []);
    if (narrow) return tabs.map(tab => this.railTab(t, tab, this.tabInfo(tab, ps, ag), ag.filter(a => a.tab === tab.id)));
    this.pinnedSet = pinned;
    this.tabIndex = new Map(tabs.map((tab, i) => [tab.id, i]));
    this.tabOrder = tabs.map(tab => tab.id);
    this.checkSettle("tab");
    this.tabKeys = new Map();
    this.tabRoot = new Map();
    this.groupMeta = new Map();
    this.groupH = new Map();
    // Agent titles often end in " - <folder>"; the space already says that, so drop it.
    const trim = info => { const name = shown?.name, cut = name && info.title.endsWith(` - ${name}`) ? info.title.slice(0, -(name.length + 3)).trim() : ""; return cut ? { ...info, title: cut } : info; };
    const rowFor = tab => this.tabRow(t, tab, trim(this.tabInfo(tab, ps, ag)), ag.filter(a => a.tab === tab.id));
    const blockedTab = tab => ag.some(a => a.tab === tab.id && a.status === "blocked" && this.needs(a));
    // A folded group still shows its active tab and its first blocked one, styled like any row;
    // more blocked tabs fold into one line.
    const rowsFor = (items, key = null) => {
      const folded = key !== null && shown && this.folded(shown.id, key);
      let keep = null, more = 0;
      if (folded) {
        const blocked = items.filter(blockedTab), all = this.showBlocked.has(key);
        keep = new Set([...items.filter(tab => tab.active), ...(all ? blocked : blocked.slice(0, 1))].map(tab => tab.id));
        more = blocked.filter(tab => !keep.has(tab.id)).length;
      }
      const first = items.filter(tab => pinned.has(tab.id)), rest = items.filter(tab => !pinned.has(tab.id));
      // Ungrouped tabs are plain rows.
      if (key === null) return [...first.map(rowFor), ...(first.length && rest.length ? [div().h(1).mx(8).my(4).bg(t.border)] : []), ...rest.map(rowFor)];
      // Grouped tabs stay rendered when folded. Each sits in a slot 1px taller than the row (the gap between rows)
      // that animates to height 0 and fades, so folding and unfolding glide. Slots hold the row clipped.
      const shownTab = tab => !keep || keep.has(tab.id);
      // Slots clip their row, except while a tab drag lifts a row out of its slot.
      const lifting = Boolean(this.dragging("tab")) || this.settle?.kind === "tab";
      const slot = (id, on, h, child) => div().id(id).flex_none().min_w(0).when(!lifting, e => e.overflow_hidden()).h(on ? h : 0).opacity(on ? 1 : 0)
        .transition("height", { duration: 220, easing: "ease-out" }).transition("opacity", { duration: 220, easing: "ease-out" })
        .child(child);
      const rowSlot = tab => slot(`fold-${key}-${tab.id}`, shownTab(tab), 35, div().pl(10).child(rowFor(tab)));
      const sepOn = first.length > 0 && rest.length > 0 && first.some(shownTab) && rest.some(shownTab);
      const kids = [...first.map(rowSlot), ...(first.length && rest.length ? [slot(`fold-sep-${key}`, sepOn, 10, div().h(1).mx(8).my(4).bg(t.border))] : []), ...rest.map(rowSlot)];
      if (more) kids.push(slot(`fold-more-${key}`, true, 24, h_flex().id(`more-blocked-${key}`).h(23).ml(10).px(8).gap(6).flex_none().items_center().rounded(6)
        .text_size(11).font_medium().text_color(t.blocked).cursor_pointer().hover(e => e.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { this.showBlocked.add(key); cx.notify(); })
        .child(div().size(6).flex_none().rounded_full().bg(t.blocked)).child(`+${more} more need${more === 1 ? "s" : ""} you`)));
      // Block height for group drags: heading with its margin (26), the gap (1), then the rows as they will be.
      this.groupH.set(key, 27 + [...first, ...rest].reduce((n, tab) => n + (shownTab(tab) ? 35 : 0), 0) + (sepOn ? 10 : 0) + (more ? 24 : 0));
      return [v_flex().id(`group-rows-${key}`).flex_none().min_w(0).children(kids)];
    };
    const st = groupState(shown?.id), groups = new Map(), other = [];
    for (const tab of tabs) {
      const pane = ps.find(p => p.tab === tab.id && p.terminal && p.cwd);
      const checkout = pane && this.worktrees.get(this.worktreeKey(shown.machine, pane.cwd));
      const root = checkout?.root;
      if (root) this.tabRoot.set(tab.id, root);
      const gid = st.members[tab.id];
      if (gid && st.groups[gid]) {
        const key = userKey(gid);
        if (!groups.has(key)) groups.set(key, { label: st.groups[gid].name, kind: "user", pinned: Boolean(st.groups[gid].pinned), tabs: [] });
        groups.get(key).tabs.push(tab);
        continue;
      }
      if (!root) { other.push(tab); continue; }
      if (!groups.has(root)) groups.set(root, { label: pane.branch || root.split(/[/\\]/).filter(Boolean).at(-1) || root, kind: "checkout", linked: checkout.linked, main: checkout.main ?? (checkout.linked === false ? root : null),
        pinned: Boolean(st.pins[root]) || (checkout.linked === false && !st.unpinned.includes(root)), tabs: [] });
      groups.get(root).tabs.push(tab);
    }
    // Pinned groups keep their heading, empty, so the way back is where it was. The main checkout starts pinned.
    const mainRoot = tabs.map(tab => ps.find(p => p.tab === tab.id && p.terminal && p.cwd)).map(p => p && this.worktrees.get(this.worktreeKey(shown.machine, p.cwd))?.main).find(Boolean);
    if (mainRoot && !groups.has(mainRoot) && !st.unpinned.includes(mainRoot)) groups.set(mainRoot, { label: st.pins[mainRoot]?.label ?? (mainRoot.split(/[/\\]/).filter(Boolean).at(-1) || mainRoot), kind: "checkout", linked: false, main: mainRoot, pinned: true, tabs: [], closed: true });
    for (const [root, pin] of Object.entries(st.pins)) if (!groups.has(root)) groups.set(root, { label: pin.label, kind: "checkout", linked: pin.linked, main: pin.main, pinned: true, tabs: [], closed: true });
    for (const [id, g] of Object.entries(st.groups)) if (g.pinned && !groups.has(userKey(id))) groups.set(userKey(id), { label: g.name, kind: "user", pinned: true, tabs: [], closed: true });
    for (const [key, group] of groups) this.groupMeta.set(key, group);
    // Grouping shows with two or more checkouts, any worktree, or any group or pin you made.
    const made = Object.keys(st.groups).length > 0 || Object.keys(st.pins).length > 0;
    const flat = !made && groups.size < 2 && ![...groups.values()].some(group => group.linked === true);
    // Tabs only move inside their own group and pinned/unpinned block.
    if (!flat) for (const [key, group] of groups) for (const tab of group.tabs) this.tabKeys.set(tab.id, key);
    if (flat) { this.groupTabs = null; this.groupIndex = null; this.closedKeys = []; return rowsFor(tabs); }
    // Empty pinned groups sit where they were dragged to (stored per space; by default last).
    const closed = [...groups].filter(([, group]) => group.closed);
    this.closedKeys = closed.map(([key]) => key);
    this.closedSpace = shown.id;
    if (closed.length) {
      const open = [...groups].filter(([, group]) => !group.closed);
      const saved = ([key]) => Number(localStorage.getItem(`daily-side.closed.${shown.id}.${key}`) ?? (key === mainRoot ? localStorage.getItem(`daily-side.closed-main.${shown.id}`) : null) ?? Infinity);
      closed.map(entry => [entry, saved(entry)]).sort((a, b) => a[1] - b[1])
        .forEach(([entry, at]) => open.splice(Math.max(0, Math.min(open.length, Number.isFinite(at) ? at : open.length)), 0, entry));
      groups.clear();
      for (const [key, group] of open) groups.set(key, group);
    }
    // Reopening one: the new tab lands last, so move its group back to the place it had.
    const back = this.reopenMain;
    if (back && back.space === shown.id && groups.get(back.root)?.tabs.length && !groups.get(back.root).closed) {
      this.reopenMain = null;
      const order = [...groups.keys()].filter(key => key !== back.root);
      order.splice(Math.min(back.index, order.length), 0, back.root);
      [...order.flatMap(key => groups.get(key).tabs.map(tab => tab.id)), ...other.map(tab => tab.id)]
        .forEach((id, n) => run("tab.move", { id, index: n + 1 }));
    }
    // Draggable groups: every group, the empty pinned ones too. "No checkout" stays last.
    const movable = [...groups];
    this.groupTabs = new Map(movable.map(([key, group]) => [key, group.tabs.map(tab => tab.id)]));
    this.groupIndex = new Map(movable.map(([key], i) => [key, i]));
    this.groupOrder = movable.map(([key]) => key);
    this.checkSettle("group");
    this.otherTabs = other.map(tab => tab.id);
    this.groupLast = new Map(movable.map(([key, group]) => {
      const rest = group.tabs.filter(tab => !pinned.has(tab.id));
      return [key, (rest.length ? rest : group.tabs).at(-1)?.id];
    }));
    const labels = [...groups.values()].map(group => group.label);
    const rank = { blocked: 4, done: 3, working: 2, idle: 1 };
    // The icon says which kind of group: a house for the main checkout, a fork for a worktree, layers for yours.
    const kindIcon = (key, group, missing) => missing ? icon("folder", 12).text_color(t.blocked)
      : group.kind === "user" ? icon("layers", 12) : key === "" ? icon("folder", 12)
      : svg(`mods/daily-side/checkout-${group.linked === true ? "worktree" : "main"}.svg`).size(12).flex_none();
    const section = (key, label, detail, group) => {
      const items = group.tabs, closed = Boolean(group.closed), hot = this.hoverSection === key;
      const folded = items.length > 0 && this.folded(shown.id, key);
      const check = closed && !isUserKey(key) ? this.missing.get(key) : null, missing = Boolean(check?.missing), recreating = this.recreating.has(key);
      const groupMenu = () => {
        const options = { menu: "group", space: shown.id, key, kind: group.kind, label: group.label, pinned: group.pinned, folded, count: items.length, missing, branchGone: Boolean(check?.branchGone) };
        openOverlay({ mod: "daily-side", kind: "popup", width: 220, height: menuHeight(options), props: options });
      };
      const open = (cx) => this.newIn(shown.id, key, cx);
      // Status of a folded group: its most urgent agent, as a compact chip, and how many tabs it holds.
      const here = ag.filter(a => items.some(tab => tab.id === a.tab) && (a.status !== "blocked" || this.needs(a)));
      const top = here.reduce((best, a) => (rank[a.status] ?? 0) > (rank[best?.status] ?? 0) ? a : best, null);
      const since = here.filter(a => a.status === "working").map(a => a.since).filter(x => x != null).sort((a, b) => a - b)[0] ?? null;
      // Reordering only means something with two or more groups. It shows on hover: the open hand,
      // the row wash and a grip in the trailing slot; nothing at rest, so the list stays quiet.
      const canDrag = Boolean(key) && this.groupIndex.has(key) && this.groupIndex.size > 1, gs = canDrag ? this.groupDrop(key) : null, off = this.groupOffset(key);
      const dragOn = Boolean(this.dragging("group"));
      const tabDrag = this.dragging("tab"), dropOk = tabDrag && Boolean(key) && this.canDropOnGroup(tabDrag.id, key), dropHere = dropOk && tabDrag.over === `head:${key}`;
      const color = missing ? t.blocked : closed ? (hot ? t.foreground : t.dim) : items.some(tab => tab.active) ? t.accent : t.muted;
      const tip = `${detail}${group.pinned ? "\nPinned: stays when its last tab closes." : ""}${missing ? (check.branchGone ? "\nThe folder and its branch are gone. Click to unpin." : "\nThe folder is gone. Click to recreate or unpin.") : closed ? "\nNo tabs open here. Click to open one." : items.length ? `\nClick to ${folded ? "expand" : "collapse"}.` : ""}${canDrag ? "\nDrag to reorder." : ""}`;
      // One block per group (heading and rows) so a group drag moves it whole. gap(1) matches the list's own gap.
      return [v_flex().id(`group-block-${key}`).flex_none().min_w(0).relative().gap(1)
        .top(off.top).transition("top", { duration: off.ms, easing: "ease-out" }).child(
        h_flex().id(`checkout-${key}`).h(23).mt(3).pl(2).pr(4).gap(4).flex_none().items_center().rounded(6).relative()
          .when(canDrag, e => e.on_mouse_down("left", (ev, cx) => { cx.stop_propagation(); this.press("group", key, ev); }))
          .on_mouse_move((ev, cx) => { if (this.drag?.kind === "tab" && key) this.dragMove("tab", `head:${key}`, ev, cx); })
          .when(off.lifted, e => e.bg(t.raised).shadow_md())
          .when(canDrag && !closed, e => e.cursor_grab())
          .hover(x => x.bg(t.hover)).cursor_pointer()
          .when(dropHere, e => e.bg(t.selected).border(1).border_color(t.accent))
          .when(Boolean(tabDrag) && !dropOk, e => e.cursor_no_drop())
          .on_click((_e, cx) => {
            if (this.consumeClick() || recreating) return;
            if (missing) return groupMenu();
            if (closed) return open(cx);
            if (items.length) { this.setFold(shown.id, key, !folded); cx.notify(); }
          })
          .when(Boolean(key), e => e.on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); groupMenu(); }))
          .when(dragOn && !gs?.source, e => canDrag ? e.cursor_grabbing() : e.cursor_no_drop())
                    .text_size(11).font_medium().text_color(color)
          .tooltip(tip).accessibility_label(`${label}, ${items.length ? `${items.length} tab${items.length === 1 ? "" : "s"}, ${folded ? "collapsed" : "expanded"}` : missing ? "missing" : "no tabs"}`)
          .on_hover((on, cx) => { this.hoverSection = on ? key : this.hoverSection === key ? null : this.hoverSection; if (!on) { this.dragLeave("tab", `head:${key}`, cx); } cx.notify(); })
          .child(h_flex().size(16).flex_none().items_center().justify_center().text_color(t.dim)
            .when(items.length > 0, e => e.child(icon(folded ? "chevron-right" : "chevron-down", 11))))
          .child(kindIcon(key, group, missing)).child(div().flex_1().min_w(0).truncate().child(label))
          .when(group.pinned, e => e.child(icon("pin", 11).text_color(t.dim)))
          .when(recreating, e => e.child(statusChip(t, "working", { compact: true })).child(div().flex_none().text_color(t.working).child("Recreating")))
          .when(missing && !recreating, e => e.child(div().flex_none().text_color(t.blocked).child("Missing")))
          // Chip and count stay rendered so they fade (and widen) in when the group folds. Content is right aligned.
          .when(items.length > 0, e => e.child(h_flex().id(`fold-info-${key}`).flex_none().h_full().items_center().justify_end().gap(4).overflow_hidden()
            .w(folded ? (top ? 28 : 0) + 8 * String(items.length).length : 0).opacity(folded ? 1 : 0)
            .transition("width", { duration: 180, easing: "ease-out" }).transition("opacity", { duration: 180, easing: "ease-out" })
            .when(Boolean(top), x => x.child(statusChip(t, top.status, { since, compact: true })))
            .child(div().flex_none().text_color(t.muted).child(String(items.length)))))
          // Grip and new-tab button stay rendered: width and opacity animate on hover instead of shrinking the label.
          .when(canDrag, e => e.child(this.hoverReveal(`grip-slot-${key}`, hot && !dragOn && !folded, 16, 150,
            svg("mods/daily-side/grip.svg").size(12).ml(4).flex_none().text_color(t.dim))))
          .when(Boolean(key) && !missing && !recreating, e => e.child(this.hoverReveal(`plus-slot-${key}`, hot || closed, 22, 150,
            h_flex().id(`checkout-new-${key}`).size(18).ml(4).flex_none().items_center().justify_center().rounded(4)
            .text_color(hot ? t.foreground : t.dim).hover(x => x.bg(t.hover)).cursor_pointer()
            .tooltip("New tab in this group").accessibility_label(`New tab in ${label}`)
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); open(cx); })
            .child(icon("plus", 12))))),
        ).children(rowsFor(items, key))];
    };
    const detailOf = (key, group) => group.kind === "user" ? "Your group" : `${group.linked === true ? "Worktree" : group.linked === false ? "Main checkout" : "Checkout"}: ${key}`;
    return [...[...groups].flatMap(([key, group]) => section(key,
      labels.filter(label => label === group.label).length > 1 && group.kind !== "user" ? `${group.label} · ${key.split(/[/\\]/).filter(Boolean).at(-1)}` : group.label,
      detailOf(key, group), group)),
      ...(other.length ? section("", "No checkout", "Tabs whose folder isn't a git checkout", { kind: "other", tabs: other }) : [])];
  }
  // Sideways scroll over the sidebar switches profile: one step per gesture, no wrap-around.
  swipe(e, cx) {
    const lines = e.delta_lines, dx = lines ? lines.x * 40 : e.delta.x, dy = lines ? lines.y * 40 : e.delta.y;
    const now = Date.now();
    if (e.touch_phase === "started" || now - (this.swipeAt ?? 0) > 400) { this.swipeX = 0; this.swipeDone = false; }
    this.swipeAt = now;
    if (e.touch_phase === "ended" || e.touch_phase === "cancelled") { this.swipeX = 0; this.swipeDone = false; return; }
    if (this.swipeDone || Math.abs(dx) <= Math.abs(dy)) return;
    this.swipeX = (this.swipeX ?? 0) + dx;
    if (Math.abs(this.swipeX) < 60) return;
    this.swipeDone = true;
    const list = profiles(), i = list.findIndex(p => p.id === activeProfile()), next = list[i + (this.swipeX < 0 ? 1 : -1)];
    if (next) { setProfile(next.id); cx.notify(); }
  }
  // Dock badge: agents blocked in other profiles. Only the sidebar copy sets it, and only on change.
  syncBadge(n) {
    if (n === this.badge) return;
    this.badge = n;
    if (!checking()) setBadge(n ? String(n) : null);
  }
  // Peek: hovering a profile mark shows its agents; the peek stays while the pointer is on a mark
  // or in the Agents section, with a short grace for the way between them.
  releasePeek(cx) {
    cx.timer.after(PEEK_GRACE, c => {
      if (this.overMark || this.overPulse) return;
      if (this.peek) { this.peek = null; c.notify(); }
    });
  }
  profileFooter(t, narrow, ag, well, cx) {
    const list = profiles(), active = profileSettings(), by = waitingByProfile(ag);
    const blockedElsewhere = list.reduce((n, p) => n + (p.id === active.id ? 0 : by.get(p.id)?.blocked.length ?? 0), 0);
    this.syncBadge(blockedElsewhere);
    // Profile carousel, centred like Arc's: every profile as a mark, the active one sitting in a well.
    // A waiting profile gets one badge: red with the count when an agent there needs you, blue when they only finished.
    // Click switches; right-click (or clicking the active one) opens that profile's menu.
    const menu = (p) => {
      const props = { menu: "profile", profile: p.id };
      openOverlay({ mod: "daily-side", kind: "popup", width: 216, height: menuHeight(props), props });
    };
    // Tiles stay still on a switch; only the well under the active profile moves to it.
    const at = Math.max(0, list.findIndex(p => p.id === active.id));
    const tile = (p, i) => {
      const on = p.id === active.id, w = on ? null : by.get(p.id), words = w ? waitWords([{ profile: p, ...w }]) : "";
      const label = on ? `${p.name} · Right-click for options` : `${words || p.name}${i < 9 ? ` · ⌃⌘${i + 1}` : ""}`;
      return h_flex().id(`profile-tile-${p.id}`).size(30).flex_none().items_center().justify_center().rounded(8).relative().cursor_pointer()
        .when(!on, e => e.hover(x => x.bg(t.hover)))
        .child(h_flex().id(`profile-mark-${p.id}`).flex_none().items_center().justify_center().rounded(6).bg(p.color)
          .text_color(markInk(p.color)).text_size(10).font_semibold().child(p.mark)
          .transition("width", { duration: 200, easing: "ease-out" }).transition("height", { duration: 200, easing: "ease-out" })
          .w(on ? 22 : 18).h(on ? 22 : 18))
        .when(Boolean(w), x => x.child(waitBadge(t, w, `profile-badge-${p.id}`)))
        .tooltip(label).accessibility_label(label)
        .on_mouse_down("left", (_e, c) => c.stop_propagation())
        .on_mouse_down("right", (_e, c) => { c.stop_propagation(); menu(p); })
        .on_hover((hovered, c) => {
          if (hovered) { this.overMark = p.id; if (!on && this.peek !== p.id) { this.peek = p.id; c.notify(); } }
          else { if (this.overMark === p.id) this.overMark = null; this.releasePeek(c); }
        })
        .on_click(() => { this.peek = null; on ? menu(p) : setProfile(p.id); });
    };
    const slide = { duration: 240, easing: "ease-out" };
    const indicator = div().id("profile-well").absolute().size(30).rounded(8).bg(well).border(1).border_color(t.input)
      .when(narrow, e => e.left(0).transition("top", slide).top(at * 32))
      .when(!narrow, e => e.top(0).transition("left", slide).left(at * 32));
    const track = (narrow ? v_flex() : h_flex()).id("profile-track").relative().flex_none().gap(2).items_center()
      .child(indicator).children(list.map(tile));
    const carousel = (narrow ? v_flex() : h_flex()).id("profile-carousel").gap(2).items_center().justify_center()
      .when(!narrow, e => e.flex_1().min_w(0).overflow_x_scroll())
      .child(track);
    const button = (id, glyph, label, action) => h_flex().id(id).size(28).flex_none().items_center().justify_center().rounded(8).text_color(t.muted).hover(e => e.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(label).accessibility_label(label).on_mouse_down("left", (_e,c) => c.stop_propagation()).on_click(action).child(icon(glyph, 15));
    return h_flex().w_full().flex_none().items_center().gap(4)
      .when(narrow, e => e.flex_col().pb(8)).when(!narrow, e => e.h(44).px(8))
      .child(button("app-settings", "settings", "Settings", () => run("app.settings", {})))
      .child(carousel)
      .child(button("fold-sidebar", "sidebar", narrow ? "Expand sidebar · ⌘B" : "Fold sidebar · ⌘B", toggleSidebar));
  }
  renderBody(t, shown, all, ag, narrow, well, wellHover, cx) {
    const active = activeProfile(), profileSpaces = all.filter(s => inProfile(s)), listOpen = this.listOpen();
    const mark = color(t, shown?.id), slot = profileSpaces.findIndex(s => s.id === shown?.id) + 1;
    const activeSpaces = profileSpaces.filter(s => s.id !== shown?.id && ag.some(a => a.space === s.id && a.status !== "idle")).slice(0, 4);
    const dotSpaces = profileSpaces.filter(s => s.id === shown?.id || activeSpaces.includes(s));
    const spaceToggle = h_flex().w_full().h(28).items_center()
      .child(h_flex().id("all-spaces").flex_1().min_w(0).h(24).px(7).rounded(6).gap(6).items_center().text_size(11).text_color(t.muted).hover(e => e.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .tooltip(listOpen ? "Collapse spaces (⇧⌘S)" : "Expand spaces (⇧⌘S)")
        .on_click((_e, cx) => { this.toggleSpaces(); cx.notify(); })
        .child(icon("layers", 13)).child(div().flex_1().min_w(0).truncate().child(`Spaces · ${profileSpaces.length}`)).child(div().text_size(10).text_color(t.dim).child("⇧⌘S")).child(icon(listOpen ? "chevron-down" : "chevron-right", 11)))
      .child(h_flex().id("new-space").size(24).flex_none().items_center().justify_center().rounded(6).text_color(t.muted).hover(e => e.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("New space (⌘N)")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e,cx) => this.newSpace(cx)).child(icon("plus", 13)));
    const others = profileSpaces;
    this.spaceOrder = others.map(s => s.id);
    this.checkSettle("space");
    const list = v_flex().id("space-list").overflow_y_scrollbar().mode("hover").gap(1).transition("height", { duration: 260, easing: "ease-out" }).transition("opacity", { duration: 200, easing: "ease-out" }).when(listOpen, e => e.h(Math.min(others.length * 32, 224)).opacity(1)).when(!listOpen, e => e.h(0).opacity(0))
      .children(others.map(s => {
        const aa = ag.filter(a => a.space === s.id), a = aa.find(x => x.status === "blocked" && this.needs(x)) ?? aa.find(x => x.status === "done") ?? aa.find(x => x.status === "working");
        const doneCount = aa.filter(x => x.status === "done").length;
        const label = a ? "" : age(aa);
        const profileIndex = profileSpaces.findIndex(x => x.id === s.id) + 1;
        const off = this.dragOffset("space", s.id);
        const ds = this.dragState("space", s.id, all.findIndex(x => x.id === s.id), (from, to) => this.spaces.dropIndex(from, to, all) !== null);
        return h_flex().id(`spacerow-${s.id}`).h(32).flex_none().items_center().gap(8).px(8).rounded(8).relative()
          .top(off.top).transition("top", { duration: off.ms, easing: "ease-out" })
          .when(off.lifted, e => e.bg(t.raised).shadow_md()).when(ds?.dim, e => e.opacity(0.4))
          .on_mouse_down("left", (e) => { this.press("space", s.id, e); this.drag.index = all.findIndex(x => x.id === s.id); })
          .on_hover((hovered, cx) => { if (!hovered) this.dragLeave("space", s.id, cx); })
          .when(ds && !ds.source, e => ds.valid ? e.cursor_grabbing() : e.cursor_no_drop())
          .when(s.id === shown?.id, e => e.bg(accentWash(t, "1a")).text_color(t.foreground).font_semibold().child(accentBar(t)))
          .when(s.id !== shown?.id, e => e.text_color(t.muted))
          .hover(e => e.bg(t.hover).text_color(t.foreground)).cursor_pointer()
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.spaces.menu(s, undefined, cx); })
          .on_click(() => { if (!this.consumeClick()) run("space.select", {id:s.id}); }).child(h_flex().size(18).flex_none().rounded(4).items_center().justify_center().bg(color(t,s.id)).text_color(markInk(color(t,s.id))).text_size(9).font_semibold().child(initials(s.name))).child(div().flex_1().min_w(0).truncate().text_size(12).when(doneCount > 0 && a?.status === "done", e => e.text_color(t.foreground).font_semibold()).child(s.name))
          // Blocked wins alone; done shows as a count of unread finishes; working keeps its spinner.
          .child(a?.status === "done" ? doneBadge(t, doneCount) : a ? statusChip(t, a.status, { since: a.since, compact: a.status !== "blocked" }) : div().flex_none().text_size(11).text_color(t.dim).child(label))
          .when(profileIndex <= 9, e => e.child(keycap(profileIndex, true, "⌃")));
      }));
    const blockedOther = ag.find(a => a.status === "blocked" && this.needs(a) && a.space !== shown?.id && profileOf(all.find(s => s.id === a.space)) === active);
    const ps = panes(), tabRows = this.tabRows(t, shown, ps, ag, narrow);
    return v_flex().flex_1().min_h(0).px(narrow ? 3 : 12).gap(8)
      .when(!narrow, e => e.child(v_flex()
        .child(h_flex().id("current-space-heading").items_center().gap(8).px(2).h(31)
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); if (shown) this.spaces.menu(shown, undefined, cx); })
          .when(Boolean(shown), row => row.child(h_flex().size(24).flex_none().rounded(6).bg(mark).items_center().justify_center().text_color(markInk(mark)).font_semibold().text_size(10).child(initials(shown.name))))
          .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(shown?.name ?? "No space"))
          .when(slot > 0 && slot <= 9, row => row.child(keycap(slot, true, "⌃"))))
        .child(this.commandField(t, this.workspace(shown, ps), well, wellHover))
        .child(this.favorites(t, well, wellHover))
        .child(spaceToggle).child(list).child(div().h(1).flex_none().bg(t.border))))
      .when(Boolean(blockedOther) && !narrow && !pulseOpen(), e => e.child(h_flex().h(32).flex_none().items_center().gap(8).px(8).rounded(8).border(1).border_color(`${t.blocked}66`).bg(`${t.blocked}14`).text_color(t.blocked).cursor_pointer()
        .on_click(() => run("pane.focus", {terminal:blockedOther.address})).child(div().size(6).flex_none().rounded_full().bg(t.blocked)).child(div().flex_1().truncate().text_size(12).child(`${blockedOther.space_name} needs you`)).child(keycap("J"))))
      .when(narrow, e => e.items_center().child(this.favorites(t, well, wellHover, true)).children(dotSpaces.map(s => {
        const here = ag.filter(a => a.space === s.id), mark = color(t,s.id);
        const blocked = here.some(a => a.status === "blocked" && this.needs(a)), done = !blocked && here.some(a => a.status === "done");
        const waiting = blocked || done, dot = blocked ? t.blocked : t.done;
        const label = `${s.name}${blocked ? " · Needs you" : done ? " · Done" : ""}`;
        return h_flex().id(`rail-space-${s.id}`).size(25).items_center().justify_center().rounded(6).relative().bg(mark).text_color(markInk(mark)).text_size(9).font_semibold().tooltip(label).accessibility_label(label).cursor_pointer().on_click(()=>run("space.select",{id:s.id})).child(initials(s.name))
          .when(waiting, x=>x.child(div().absolute().top(0).right(0).size(7).rounded_full().bg(dot)));
      })))
      .when(!narrow && Boolean(shown), e => e.child(h_flex().h(20).flex_none().px(8).items_center().text_size(11).font_medium().text_color(t.dim).child("Tabs")))
      .when(narrow && tabRows.length > 0, e => e.child(div().w(20).h(1).flex_none().bg(t.border)))
      .child(v_flex().id("arc-tabs").flex_1().min_h(0).overflow_y_scrollbar().mode("hover").gap(1).when(narrow, e => e.w_full().items_center().gap(2)).children(tabRows)
        .when(Boolean(shown) && !narrow, e => e.child(h_flex().id("profile-new-tab").h(33).items_center().gap(8).px(8).text_color(t.muted).hover(x=>x.bg(t.hover)).cursor_pointer().on_click((_e,cx)=>this.newTab(cx)).child(icon("plus",14)).child(div().flex_1().text_size(12).child("New tab")).child(keycap("T")))))
      .when(!narrow && this.part === "arc", e => e.child(this.pulse.render(t, { profile: this.peek ?? active, active, shownId: shown?.id, needs: a => this.needs(a),
        maxHeight: Math.max(120, Math.round((this.height ?? 720) * 0.4)),
        onHover: (hovered, c) => { this.overPulse = hovered; if (!hovered) this.releasePeek(c); } }, cx)));
  }
  render(cx) {
    let t = theme();
    if (this.newSpaceDialog) return this.newSpaceDialog.render(t);
    if (this.profileOverlay) return this.profileOverlay.render(t);
    if (this.menu) return this.menu.render(t);
    if (this.groupPicker) return this.groupPicker.render(t);
    if (this.part === "arc" && this.live) {
      const cmd = shared("tabs.group-command");
      if (cmd && cmd.at !== this.groupCommandAt) { this.groupCommandAt = cmd.at; this.groupCommand(cmd.c, cmd.args ?? {}, cx); }
    }
    if (this.part === "profile-empty") return v_flex().size_full().justify_center().items_center().gap(10).bg(t.background)
      .child(div().text_size(17).font_semibold().text_color(t.foreground).child(`No spaces in ${profileName()}`))
      .child(div().text_size(13).text_color(t.muted).child("Create a space to get started, or switch profiles."))
      .child(h_flex().id("profile-empty-create").h(32).px(12).gap(6).items_center().rounded(8).bg(t.solid).text_color(t.solid_foreground).cursor_pointer().on_click((_e,cx)=>this.newSpace(cx)).child(icon("plus", 13)).child("New space"));
    if (this.part !== "arc" && this.part !== "spaces") return div().size_full();
    const all=spaces(), ag=agents(), shown=all.find(s=>s.active && inProfile(s));
    try { this.spaces.rows(t,true,all); } catch {}
    const root=layout(), node=findNode(root,SIDEBAR.id); rememberWidth(root,node); const narrow=!expanded(node?.size?.px??DEFAULT_SIDEBAR_WIDTH);
    const inbox=ag.filter(a=>profileOf(all.find(s=>s.id===a.space))===activeProfile()&&this.needs(a)); setAgentOrder(inbox.concat(ag.filter(a=>profileOf(all.find(s=>s.id===a.space))===activeProfile()&&!this.needs(a))).map(a=>a.address));
    // The theme alone colours the sidebar (no space or profile wash). The selected space row uses the
    // theme's own selection; the selected tab is a neutral raised card.
    const dark = isDark(t), tint = t.chrome;
    t = { ...t, selected: t.raised, spaceSelected: t.selected };
    const well = accentWash(t, "24"), wellHover = accentWash(t, "38");
    return v_flex().id("arc-root").size_full().relative().bg(tint).text_color(t.foreground)
      .on_size_change((size, cx) => { this.rootSize = size; const h = size.height / (settings().zoom || 1); if (Math.abs(h - (this.height ?? 0)) > 1) { this.height = h; cx.notify(); } })
      .on_scroll_wheel((e, cx) => this.swipe(e, cx))
      .on_window_mouse_up("left", (e, cx) => this.dragEnd(e, cx))
      .on_window_mouse_move((e, cx) => { if (!this.drag) return; if (e.pressed_button !== "left") { this.drag = null; cx.notify(); } else if (this.dragTrack(e)) cx.notify(); })
      .child(this.profileBadge(t, narrow))
      .child(this.profileFade(cx, activeProfile(), this.renderBody(t, shown, all, ag, narrow, well, wellHover, cx)))
      // Outside the fade: the profile switcher stays put while the body slides.
      .child(div().flex_none().px(narrow ? 3 : 12).child(this.profileFooter(t, narrow, ag, well, cx)));
  }
  // Room for the window buttons. The footer's profile switcher is the one place that names the profile.
  profileBadge(t, narrow) {
    return h_flex().h(44).flex_none().items_center().justify_end().pr(narrow ? 0 : 12);
  }

  // Profile switch: render the body hidden and nudged down once, then let the
  // native transitions bring it back to its place.
  profileFade(cx, profile, body) {
    if (this.fadeProfile !== undefined && this.fadeProfile !== profile && !this.fading) {
      this.fading = true;
      // Slide in from the side the new profile sits on: later profiles come from the right.
      const ids = profiles().map(p => p.id);
      this.fadeFrom = ids.indexOf(profile) > ids.indexOf(this.fadeProfile) ? 24 : -24;
      cx.timer.after(16, c => { this.fading = false; c.notify(); });
    }
    this.fadeProfile = profile;
    const hidden = this.fading;
    return v_flex().id("profile-clip").flex_1().min_h(0).overflow_hidden().child(v_flex().id("profile-fade").size_full().relative()
      .transition("opacity", { duration: hidden ? 0 : 240, easing: "ease-out" })
      .transition("left", { duration: hidden ? 0 : 260, easing: "ease-out" })
      .opacity(hidden ? 0 : 1).left(hidden ? (this.fadeFrom ?? 24) : 0)
      .child(body));
  }
}
