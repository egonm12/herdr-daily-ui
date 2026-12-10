import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, checking, exec, focused, home, knownAgents, layout, layoutOptions, keys, nextCommand, notify, openOverlay, panes, props, run, setAgentOrder, setBadge, setShared, settings, shared, spaces, theme, window } from "herdr";
import { activeProfile, agentInProfile, assignNewSpace, cycleProfile, followShownSpace, hiddenNeeds, inProfile, profileName, profileOf, profileSettings, profiles, setProfile } from "./profile.js";
import { ProfileOverlay } from "./profile-ui.js";
import { ThemeSync } from "./theme.js";
import { NewSpaceDialog } from "./new-space.js";
import { SidebarMenu, confirmTabClose, icon } from "./menus.js";
import { SpaceList } from "./spaces.js";
import { color, hex, initials, markInk } from "./space-mark.js";
import { rowLook, statusChip } from "./status.js";
import { elsewhere, waitBadge, waitingByProfile, waitWords } from "./elsewhere.js";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, rememberWidth, toggleSidebar, toggleSidebarHidden, TITLEBAR_GAP } from "./sidebar.js";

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
const keycap = (s, mac = true) => h_flex().flex_none().px(4).h(18).items_center().rounded(4).border(1).border_color(theme().border).text_size(10).text_color(theme().dim).child(`${mac ? "⌘" : "⌥"}${s}`);

export default class DailySide extends View {
  init(_p, cx) {
    const p = props();
    if (p?.newSpaceView) { this.newSpaceDialog = new NewSpaceDialog(p, cx); return; }
    if (p?.profileView) { this.profileOverlay = new ProfileOverlay(p, cx); return; }
    if (p?.menu) { this.menu = new SidebarMenu(p, cx); return; }
    this.part = p?.part ?? "arc";
    this.live = !checking();
    this.worktrees = new Map();
    this.seenBlocks = new Map();
    this.seen = { id: null, at: 0, done: false };
    this.seenSpace = null;
    this.seenSpaceAt = 0;
    if (this.part === "profile-controller") {
      if (this.live) {
        this.themeSync = new ThemeSync();
        cx.timer.every(400, c => { if (!window()?.visible) return; this.syncProfile(); this.themeSync.sync(); this.trackMru(); this.trackSpaceMru(); this.trackAttention(c); });
        cx.spawn(async c => { for (;;) this.handleCommand(await nextCommand(), c); });
      }
      return;
    }
    if (this.part !== "arc" && this.part !== "spaces") return;
    this.spaces = new SpaceList(cx, this.live);
    this.spaces.newLocalSpace = c => this.newSpace(c);
    if (this.live) {
      this.refreshWorktrees(cx);
      cx.timer.every(1500, c => this.refreshWorktrees(c));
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
    } else if (c === "tab-next" || c === "tab-prev") {
      if (shown) run(c === "tab-next" ? "tab.next" : "tab.prev");
    } else if (c === "new-space") this.newSpace(cx);
    else if (c === "new-tab") this.newTab(cx);
    else if (c === "profiles") this.openProfiles();
    else if (c === "pick-profile") this.openProfilePicker();
    else if (c === "needed") this.goNeeded();
    else if (c === "toggle-sidebar") toggleSidebarHidden();
    else if (c === "fold-sidebar") toggleSidebar();
    else if (c === "toggle-files" || c === "toggle-changes") this.togglePanel(c.slice(7));
    else if (c === "toggle-spaces") {
      const node = findNode(layout(), SIDEBAR.id);
      if (node && (node.hidden || !expanded(node.size?.px ?? DEFAULT_SIDEBAR_WIDTH))) toggleSidebar();
      this.toggleSpaces();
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
  // Release anywhere: drop on the row under the pointer, else cancel (outside the rows or the window).
  dragEnd(cx) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.active) cx.timer.after(150, () => { this.suppressClick = false; });
    if (d.active && d.over && d.over !== d.id) {
      if (d.kind === "space") {
        const index = this.spaces.dropIndex(d.id, d.over, spaces());
        if (index !== null) run("space.move", { id: d.id, index });
      } else {
        const same = this.tabGroup(d.id) === this.tabGroup(d.over), to = this.tabIndex?.get(d.over);
        if (same && to !== undefined) run("tab.move", { id: d.id, index: to + 1 });
      }
    }
    cx.notify();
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
      .on_mouse_down("right", (_e,cx) => { cx.stop_propagation(); openOverlay({ mod:"daily-side", kind:"popup", width:160, height:120, props:{menu:"tab",tab:tab.id} }); })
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
    const ds = this.dragState("tab", tab.id, this.tabIndex?.get(tab.id) ?? 0, (from, to) => this.tabGroup(from) === this.tabGroup(to));
    return rowLook(h_flex().id(`tab-${tab.id}`).h(34).flex_none().min_w(0).items_center().gap(8).px(8).rounded(8).relative()
      .when(ds?.source, e => e.opacity(0.5)).when(ds?.dim, e => e.opacity(0.4))
      .hover(e => e.bg(t.hover).text_color(t.foreground)), t, { selected: on, blocked })
      .text_color(on ? t.foreground : t.muted).cursor_pointer().when(on, e => e.child(accentBar(t)))
      .on_hover((hovered, cx) => {
        if (hovered) this.hoveredTab = tab.id;
        else { if (this.hoveredTab === tab.id) this.hoveredTab = null; this.dragLeave("tab", tab.id, cx); }
        cx.notify();
      })
      .on_mouse_move((e, cx) => this.dragMove("tab", tab.id, e, cx))
      .when(ds && !ds.source, e => ds.valid ? e.cursor_grabbing() : e.cursor_no_drop())
      .when(ds?.line, e => e.child(div().absolute().left(8).right(8).h(2).rounded_full().bg(t.accent).when(ds.line === "top", l => l.top(-1)).when(ds.line === "bottom", l => l.bottom(-1))))
      .on_mouse_down("right", (_e,cx) => { cx.stop_propagation(); openOverlay({ mod:"daily-side", kind:"popup", width:160, height:120, props:{menu:"tab",tab:tab.id} }); })
      .child(h_flex().id(`select-tab-${tab.id}`).flex_1().min_w(0).h_full().items_center().gap(8)
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.press("tab", tab.id, e); }).on_click(() => { if (!this.consumeClick()) run("tab.select", { id: tab.id }); })
        .child(info.program?.icon ? (info.program.tint ? svg(info.program.icon).size(16).flex_none().text_color(t.foreground) : image(info.program.icon).size(16).flex_none()) : icon("terminal",16))
        .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(status === "idle" && !on ? t.dim : on ? t.foreground : t.muted).when(on, e => e.font_medium()).child(info.title))
        .when(Boolean(stat), e => e.child(div().id(`tab-status-${tab.id}`).flex_none()
          .accessibility_label(working ? (elapsed ? `Working, ${elapsed} elapsed` : "Working") : blocked ? "Needs you" : idle ? "Agent idle" : "Done").tooltip(idle ? "Agent idle, waiting for you to type" : working ? "Agent working" : blocked ? "Agent needs your answer" : "Agent finished")
          .child(statusChip(t, stat, { since, compact: this.hoveredTab === tab.id && !blocked })))))
      .when(this.hoveredTab === tab.id, row => row.child(h_flex().id(`close-tab-${tab.id}`).size(22).flex_none().items_center().justify_center().rounded(6)
        .text_color(t.muted).hover(e => e.bg(t.selected).text_color(t.foreground)).tooltip("Close tab")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => confirmTabClose(tab.id, info.title))
        .child(icon("x", 13))));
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
  togglePanel(id) {
    const root = layout(), boards = id === "boards";
    const panel = findNode(root, boards ? "boards" : "panel");
    if (!panel) return;
    if (!panel.hidden && (boards || findNode(root, "panel-body")?.active === id)) {
      run("layout.hide", { id: panel.id });
      return;
    }
    setShared(`daily.panel-reveal.${id}`, layoutOptions().panel_motion !== false ? Date.now() : null);
    if (!boards) run("layout.select", { stack: "panel-body", child: id });
    run("layout.show", { id: panel.id });
  }
  // Arc's favourites: shortcuts for the panels around the terminals.
  favorites(t, well, wellHover, narrow = false) {
    const root = layout(), panel = findNode(root, "panel"), body = findNode(root, "panel-body"), boards = findNode(root, "boards"), skillshare = findNode(root, "skillshare-panel");
    const open = panel && !panel.hidden ? body?.active : null;
    const badge = shared("boards.profile-needs");
    const needs = badge?.profile === activeProfile() ? badge.count : 0;
    const panelTile = (id, glyph, label, on = open === id, badge = 0) => this.tile(t, `fav-${id}`, glyph, label, on, wellHover, () => this.togglePanel(id), badge, narrow);
    return (narrow ? v_flex().items_center().p(2).gap(2) : h_flex().mt(5).mb(6).p(3).gap(4)).rounded(8).bg(well).flex_none()
      .when(narrow, e => e.child(this.tile(t, "fav-search", "search", "Run a command · ⇧⌘P", false, wellHover, () => run("app.palette"), 0, true)))
      .child(panelTile("boards", "layers", "Boards · ⇧⌘B", boards && !boards.hidden, needs))
      .child(panelTile("files", "folder", "Files · ⇧⌘F"))
      .child(panelTile("changes", "git-compare", "Changes · ⇧⌘C"))
      .child(this.tile(t, "fav-more", "more", "More panels and settings", Boolean(skillshare && !skillshare.hidden), wellHover, () => openOverlay({ mod: "daily-side", kind: "popup", width: 220, height: 175, props: { menu: "more" } }), 0, narrow));
  }
  tile(t, id, glyph, label, on, wellHover, action, badge = 0, narrow = false) {
    return v_flex().id(id).when(narrow, e => e.size(32).flex_none()).when(!narrow, e => e.flex_1().h(44).gap(2)).items_center().justify_center().rounded(6).relative()
      .when(on, e => e.bg(wellHover).border(1).border_color(t.border)).text_color(on ? t.foreground : t.muted)
      .hover(e => e.bg(wellHover).text_color(t.foreground)).cursor_pointer().tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action)
      .child(glyph === "more" ? svg("mods/daily-side/more.svg").size(16).flex_none() : icon(glyph, 16))
      .when(!narrow, e => e.child(div().text_size(10).font_medium().child(label.split(" · ")[0].replace("More panels and settings", "More"))))
      .when(badge > 0 && narrow, e => e.child(div().absolute().top(3).right(3).size(7).rounded_full().bg(t.blocked)))
      .when(badge > 0 && !narrow, e => e.child(h_flex().absolute().top(4).right(6).h(16).min_w(16).px(4).rounded(8).items_center().justify_center().bg(t.blocked).text_color(t.background).text_size(10).font_semibold().child(String(badge))));
  }
  tabRows(t, shown, ps, ag, narrow = false) {
    const tabs = shown?.tabs ?? [], pinned = new Set(shared("tabs.pinned") ?? []);
    if (narrow) return tabs.map(tab => this.railTab(t, tab, this.tabInfo(tab, ps, ag), ag.filter(a => a.tab === tab.id)));
    this.pinnedSet = pinned;
    this.tabIndex = new Map(tabs.map((tab, i) => [tab.id, i]));
    this.tabKeys = new Map();
    // Agent titles often end in " - <folder>"; the space already says that, so drop it.
    const trim = info => { const name = shown?.name, cut = name && info.title.endsWith(` - ${name}`) ? info.title.slice(0, -(name.length + 3)).trim() : ""; return cut ? { ...info, title: cut } : info; };
    const rowFor = tab => this.tabRow(t, tab, trim(this.tabInfo(tab, ps, ag)), ag.filter(a => a.tab === tab.id));
    const rowsFor = items => {
      const first = items.filter(tab => pinned.has(tab.id)), rest = items.filter(tab => !pinned.has(tab.id));
      return [...first.map(rowFor), ...(first.length && rest.length ? [div().h(1).mx(8).my(4).bg(t.border)] : []), ...rest.map(rowFor)];
    };
    const groups = new Map(), other = [];
    for (const tab of tabs) {
      const pane = ps.find(p => p.tab === tab.id && p.terminal && p.cwd);
      const checkout = pane && this.worktrees.get(this.worktreeKey(shown.machine, pane.cwd));
      const root = checkout?.root;
      if (!root) { other.push(tab); continue; }
      if (!groups.has(root)) groups.set(root, { label: pane.branch || root.split(/[/\\]/).filter(Boolean).at(-1) || root, linked: checkout.linked, tabs: [] });
      groups.get(root).tabs.push(tab);
    }
    const flat = groups.size < 2 && ![...groups.values()].some(group => group.linked === true);
    // Tabs only move inside their own checkout section and pinned/unpinned block.
    if (!flat) for (const [root, group] of groups) for (const tab of group.tabs) this.tabKeys.set(tab.id, root);
    if (flat) return rowsFor(tabs);
    const labels = [...groups.values()].map(group => group.label);
    const section = (key, label, detail, items) => [
      h_flex().id(`checkout-${key}`).h(23).mt(3).px(8).gap(4).flex_none().items_center()
        .text_size(11).text_color(items.some(tab => tab.active) ? t.accent : t.muted).tooltip(detail)
        .child(icon(key ? "git-branch" : "folder", 12)).child(div().min_w(0).truncate().child(label)),
      ...rowsFor(items),
    ];
    return [...[...groups].flatMap(([root, group]) => section(root,
      `${group.linked === true ? "Worktree · " : group.linked === false ? "Main checkout · " : "Checkout · "}${labels.filter(label => label === group.label).length > 1 ? `${group.label} · ${root.split(/[/\\]/).filter(Boolean).at(-1)}` : group.label}`,
      root, group.tabs)), ...(other.length ? section("", "Other tabs", "Tabs without a detected checkout", other) : [])];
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
  profileFooter(t, narrow, ag, well, cx) {
    const list = profiles(), active = profileSettings(), by = waitingByProfile(ag);
    const blockedElsewhere = list.reduce((n, p) => n + (p.id === active.id ? 0 : by.get(p.id)?.blocked.length ?? 0), 0);
    this.syncBadge(blockedElsewhere);
    // Profile carousel, centred like Arc's: every profile as a mark, the active one sitting in a well.
    // A waiting profile gets one badge: red with the count when an agent there needs you, blue when they only finished.
    // Click switches; right-click (or clicking the active one) opens that profile's menu.
    const menu = (p) => {
      const rows = (p.id === active.id ? 0 : 1) + 1 + (list.indexOf(p) > 0) + (list.indexOf(p) < list.length - 1) + 2;
      openOverlay({ mod: "daily-side", kind: "popup", width: 216, height: rows * 31 + 10 + 9, props: { menu: "profile", profile: p.id } });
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
        .on_click(() => on ? menu(p) : setProfile(p.id));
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
    const list = v_flex().id("space-list").overflow_y_scrollbar().mode("hover").gap(1).transition("height", { duration: 260, easing: "ease-out" }).transition("opacity", { duration: 200, easing: "ease-out" }).when(listOpen, e => e.h(Math.min(others.length * 32, 224)).opacity(1)).when(!listOpen, e => e.h(0).opacity(0))
      .children(others.map(s => {
        const aa = ag.filter(a => a.space === s.id), a = aa.find(x => x.status === "blocked" && this.needs(x)) ?? aa.find(x => x.status === "done") ?? aa.find(x => x.status === "working");
        const label = a ? "" : age(aa);
        const profileIndex = profileSpaces.findIndex(x => x.id === s.id) + 1;
        const ds = this.dragState("space", s.id, all.findIndex(x => x.id === s.id), (from, to) => this.spaces.dropIndex(from, to, all) !== null);
        return h_flex().id(`spacerow-${s.id}`).h(32).flex_none().items_center().gap(8).px(8).rounded(8).relative()
          .when(ds?.source, e => e.opacity(0.5)).when(ds?.dim, e => e.opacity(0.4))
          .on_mouse_down("left", (e) => { this.press("space", s.id, e); this.drag.index = all.findIndex(x => x.id === s.id); })
          .on_mouse_move((e, cx) => this.dragMove("space", s.id, e, cx))
          .on_hover((hovered, cx) => { if (!hovered) this.dragLeave("space", s.id, cx); })
          .when(ds && !ds.source, e => ds.valid ? e.cursor_grabbing() : e.cursor_no_drop())
          .when(ds?.line, e => e.child(div().absolute().left(6).right(6).h(2).rounded_full().bg(t.accent).when(ds.line === "top", l => l.top(-1)).when(ds.line === "bottom", l => l.bottom(-1))))
          .when(s.id === shown?.id, e => e.bg(accentWash(t, "1a")).text_color(t.foreground).font_semibold().child(accentBar(t)))
          .when(s.id !== shown?.id, e => e.text_color(t.muted))
          .hover(e => e.bg(t.hover).text_color(t.foreground)).cursor_pointer()
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.spaces.menu(s); })
          .on_click(() => { if (!this.consumeClick()) run("space.select", {id:s.id}); }).child(h_flex().size(18).flex_none().rounded(4).items_center().justify_center().bg(color(t,s.id)).text_color(markInk(color(t,s.id))).text_size(9).font_semibold().child(initials(s.name))).child(div().flex_1().min_w(0).truncate().text_size(12).child(s.name))
          .child(a ? statusChip(t, a.status, { since: a.since, compact: a.status !== "blocked" }) : div().flex_none().text_size(11).text_color(t.dim).child(label))
          .when(profileIndex <= 9, e => e.child(keycap(profileIndex)));
      }));
    const blockedOther = ag.find(a => a.status === "blocked" && this.needs(a) && a.space !== shown?.id && profileOf(all.find(s => s.id === a.space)) === active);
    const ps = panes(), tabRows = this.tabRows(t, shown, ps, ag, narrow);
    const activeTab = shown?.tabs.find(tab => tab.active);
    const activePane = ps.find(p => p.tab === activeTab?.id && p.focused && p.cwd) ?? ps.find(p => p.tab === activeTab?.id && p.cwd);
    const main = activePane?.cwd && this.worktrees.get(this.worktreeKey(shown?.machine, activePane.cwd))?.main;
    const mainTab = main && shown?.tabs.find(tab => ps.some(p => p.tab === tab.id && p.cwd && this.worktrees.get(this.worktreeKey(shown.machine, p.cwd))?.root === main));
    return v_flex().flex_1().min_h(0).px(narrow ? 3 : 12).gap(8)
      .when(!narrow, e => e.child(v_flex()
        .child(h_flex().id("current-space-heading").items_center().gap(8).px(2).h(31)
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); if (shown) this.spaces.menu(shown); })
          .when(Boolean(shown), row => row.child(h_flex().size(24).flex_none().rounded(6).bg(mark).items_center().justify_center().text_color(markInk(mark)).font_semibold().text_size(10).child(initials(shown.name))))
          .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(shown?.name ?? "No space"))
          .when(slot > 0 && slot <= 9, row => row.child(keycap(slot))))
        .child(this.commandField(t, this.workspace(shown, ps), well, wellHover))
        .child(this.favorites(t, well, wellHover))
        .child(spaceToggle).child(list).child(div().h(1).flex_none().bg(t.border))))
      .when(Boolean(blockedOther) && !narrow, e => e.child(h_flex().h(32).flex_none().items_center().gap(8).px(8).rounded(8).border(1).border_color(`${t.blocked}66`).bg(`${t.blocked}14`).text_color(t.blocked).cursor_pointer()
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
        .when(Boolean(shown) && !narrow, e => e.child(h_flex().id("profile-new-tab").h(33).items_center().gap(8).px(8).text_color(t.muted).hover(x=>x.bg(t.hover)).cursor_pointer().on_click((_e,cx)=>this.newTab(cx)).child(icon("plus",14)).child(div().flex_1().text_size(12).child("New tab")).child(keycap("T"))))
        .when(Boolean(main) && !narrow, el => el.child(h_flex().id("open-main-checkout").h(33).items_center().gap(8).px(8).rounded(6).text_color(t.muted).hover(e => e.bg(t.hover).text_color(t.foreground)).cursor_pointer()
          .tooltip(`${mainTab ? "Switch to" : "Open a tab in"} ${main}`)
          .on_click(() => mainTab ? run("tab.select", { id: mainTab.id }) : run("tab.new", { space: shown.id, folder: main }))
          .child(icon("folder", 14)).child(div().flex_1().min_w(0).truncate().text_size(12).child(mainTab ? "Go to main checkout" : "Open main checkout")))));
  }
  render(cx) {
    let t = theme();
    if (this.newSpaceDialog) return this.newSpaceDialog.render(t);
    if (this.profileOverlay) return this.profileOverlay.render(t);
    if (this.menu) return this.menu.render(t);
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
      .on_scroll_wheel((e, cx) => this.swipe(e, cx))
      .on_window_mouse_up("left", (_e, cx) => this.dragEnd(cx))
      .on_window_mouse_move((e, cx) => { if (this.drag && e.pressed_button !== "left") { this.drag = null; cx.notify(); } })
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
