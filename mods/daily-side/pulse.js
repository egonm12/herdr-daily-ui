// Agents: the bottom of the sidebar, an overview of every agent in a profile.
// Folded, its heading counts what needs you, what works and what finished in the whole profile.
// Open: the shown space as one summary line (its tab list shows the rest), then every other space
// with something going on, by urgency, with one row per agent that needs you, finished or works.
// Idle agents are only counted. A space with more than INLINE active agents starts folded to its
// counts; agents that need you stay visible. A blocked agent shows what it asked.
// Hovering a profile mark in the footer shows that profile here (peek).
import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, hc, openOverlay, panes, run, setShared, shared, spaces, theme } from "herdr";
import { profileOf, profiles } from "./profile.js";
import { color, initials, markInk } from "./space-mark.js";
import { elapsed, spinner, statusChip } from "./status.js";
import { icon, menuHeight } from "./menus.js";
import { groupState } from "./groups.js";

// Up to this many active agents a space starts open; above it, folded to its counts.
const INLINE = 4;
// Line heights (px), fixed so the list knows where each line sits.
const ROW = 26, ASK = 18, NOTE = 18;
// Motion (ms): arrive, leave (faster), glide to a new place, open the panel, peek slide.
const ENTER = 220, EXIT = 150, MOVE = 240, OPEN = 260, PEEK = 220, SLIDE = 20;
// Opening: each row fades in this much after the one above it, up to a cap.
const STAGGER = 18, STAGGER_MAX = 140;

const CHECK = "mods/workspace-chrome/check.svg";
const RANK = { blocked: 0, done: 1, working: 2, idle: 3 };
const WORD = { blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" };
const OPEN_KEY = "agents.pulse-open";

export const pulseOpen = () => shared(OPEN_KEY) ?? localStorage.getItem("daily-side.pulse") === "true";
export function togglePulse() {
  const next = !pulseOpen();
  localStorage.setItem("daily-side.pulse", String(next));
  setShared(OPEN_KEY, next);
}

// The last line that reads like a question or request, else the last non-empty line.
function lastWords(text) {
  const lines = text.split("\n").map(l => l.replace(/[│╭╮╰╯─┃]/g, "").trim()).filter(l => l.length > 2);
  const asked = [...lines].reverse().find(l => /\?|allow|approve|permission|proceed|wants to|do you want/i.test(l));
  return (asked ?? lines.at(-1) ?? "").slice(0, 160);
}

const keycap = (t, s) => h_flex().flex_none().px(4).h(18).items_center().rounded(4).border(1).border_color(t.border).text_size(10).text_color(t.dim).child(s);

export class AgentPulse {
  constructor(live) {
    this.live = live;
    this.said = {}; // address -> { since, text }
    this.quietOpen = localStorage.getItem("daily-side.pulse-quiet") === "true";
    try { this.folds = JSON.parse(localStorage.getItem("daily-side.pulse-folds") ?? "{}") ?? {}; }
    catch { this.folds = {}; }
  }

  // Read a blocked agent's screen once per state change, to show its question.
  readScreen(a, cx) {
    const seen = this.said[a.address];
    if (!this.live || (seen && seen.since === a.since)) return;
    this.said[a.address] = { since: a.since, text: seen?.text ?? "" };
    cx.spawn(async c => {
      try {
        const r = await hc(["read", a.address, "--lines", "25"]);
        if (r.code === 0) this.said[a.address] = { since: a.since, text: lastWords(r.stdout) };
      } catch { /* the terminal went away */ }
      c.notify();
    });
  }

  // Agents of one profile, by space. Helpers (no pane of their own) only count while they need you.
  model(profile, needs) {
    const all = spaces().filter(s => profileOf(s) === profile);
    const paneIds = new Set(panes().map(p => p.pane));
    const list = agents().filter(a => paneIds.has(a.pane) || (a.status === "blocked" && needs(a)));
    const status = a => a.status === "blocked" && !needs(a) ? "idle" : a.status;
    const rows = all.map((s, i) => {
      const here = list.filter(a => a.space === s.id).map(a => ({ a, status: status(a) }))
        .sort((x, y) => RANK[x.status] - RANK[y.status] || (x.a.tab_index - y.a.tab_index));
      return { space: s, index: i + 1, agents: here, worst: here.reduce((w, x) => Math.min(w, RANK[x.status]), 9) };
    });
    const counts = { blocked: 0, working: 0, done: 0, idle: 0 };
    for (const r of rows) for (const x of r.agents) counts[x.status]++;
    return { rows, counts };
  }

  counts(t, c, empty = true) {
    const n = (color, kids) => h_flex().flex_none().items_center().gap(3).text_size(11).font_semibold().text_color(color).children(kids);
    const parts = [];
    if (c.blocked) parts.push(n(t.blocked, [div().size(7).rounded_full().bg(t.blocked), String(c.blocked)]));
    if (c.working) parts.push(n(t.working, [spinner(t, 11), String(c.working)]));
    if (c.done) parts.push(n(t.done, [svg(CHECK).size(12).flex_none().text_color(t.done), String(c.done)]));
    if (!parts.length && empty) parts.push(div().text_size(11).text_color(t.dim).child(c.idle ? `${c.idle} idle` : "No agents"));
    return parts;
  }

  // Every line of the list is an item: a stable key, a fixed height and a builder. Fixed heights
  // let the list know where each line sits, so lines can grow in, shrink out and glide to a new
  // place (FLIP: draw at the old spot without a transition, then let it slide to the new one).

  // One agent: program icon, tab name, status chip. Click goes to it; right-click opens its menu.
  agentItem(t, { a, status }, group, cx) {
    const program = a.program, name = a.tab_name || a.title || program?.name || "Agent";
    if (status === "blocked") this.readScreen(a, cx);
    const question = status === "blocked" ? this.said[a.address]?.text : "";
    const tip = [group, program?.name, `${WORD[status]}${a.since ? ` ${elapsed(a.since)}` : ""}`].filter(Boolean).join(" · ");
    const build = () => {
      const glyph = program?.icon ? (program.tint ? svg(program.icon).size(14).flex_none().text_color(t.foreground) : image(program.icon).size(14).flex_none())
        : icon("terminal", 14).text_color(t.muted);
      return v_flex().id(`pulse-agent-${a.address}`).size_full().pl(29).pr(6).rounded(6).cursor_pointer()
        .hover(e => e.bg(t.hover)).tooltip(tip).accessibility_label(`${name}, ${tip}`)
        .on_mouse_down("left", (_e, c) => c.stop_propagation())
        .on_click(() => run("agent.focus", { terminal: a.address }))
        .on_mouse_down("right", (_e, c) => {
          c.stop_propagation();
          const props = { menu: "agent", terminal: a.address, pinned: a.pinned, title: name };
          openOverlay({ mod: "daily-side", kind: "popup", width: 216, height: menuHeight(props), props });
        })
        .child(h_flex().h(ROW).flex_none().items_center().gap(7)
          .child(glyph)
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(name))
          .child(statusChip(t, status, { since: a.since })))
        .when(Boolean(question), e => e.child(div().h(ASK).flex_none().pl(21).truncate().text_size(11).text_color(t.blocked).child(`“${question}”`)));
    };
    return { key: `a:${a.address}`, h: ROW + (question ? ASK : 0), build };
  }

  toggleSpace(id, open) {
    this.folds[id] = !open;
    localStorage.setItem("daily-side.pulse-folds", JSON.stringify(this.folds));
  }

  // A space heading and, below it, one row per agent that needs you, finished or works.
  // Up to INLINE active agents a space starts open; folded, it keeps the ones that need you.
  spaceItems(t, row, peeking, cx) {
    const s = row.space, mark = color(t, s.id), st = groupState(s.id);
    const active = row.agents.filter(x => x.status !== "idle"), idle = row.agents.length - active.length;
    const open = !(this.folds[s.id] ?? active.length > INLINE);
    const shown = open ? active : active.filter(x => x.status === "blocked");
    const c = { blocked: 0, working: 0, done: 0, idle: 0 };
    for (const x of active) if (x.status !== "blocked") c[x.status]++;
    const groupOf = a => { const g = st.members[a.tab]; return g && st.groups[g] ? st.groups[g].name : null; };
    const heading = () => div().size_full().pt(4).child(h_flex().id(`pulse-space-${s.id}`).h(ROW).items_center().gap(7).px(6).rounded(6).cursor_pointer()
      .hover(e => e.bg(t.hover)).tooltip(open ? `Fold ${s.name}` : `Show every agent in ${s.name}`)
      .on_click((_e, cx) => { this.toggleSpace(s.id, !open); cx.notify(); })
      .child(icon(open ? "chevron-down" : "chevron-right", 10).text_color(t.dim))
      .child(h_flex().size(16).flex_none().rounded(4).items_center().justify_center().bg(mark).text_color(markInk(mark)).text_size(9).font_semibold().child(initials(s.name)))
      .child(div().flex_1().min_w(0).truncate().text_size(11).font_semibold().text_color(t.muted).child(s.name))
      .when(!open, e => e.children(this.counts(t, c, false)))
      .when(!peeking && row.index <= 9, e => e.child(h_flex().id(`pulse-go-${s.id}`).flex_none().cursor_pointer().tooltip(`Go to ${s.name}`)
        .on_mouse_down("left", (_e, c) => c.stop_propagation())
        .on_click((_e, c) => { c.stop_propagation(); run("space.select", { id: s.id }); })
        .child(keycap(t, `⌃${row.index}`)))));
    return [
      { key: `s:${s.id}`, h: ROW + 4, build: heading },
      ...shown.map(x => this.agentItem(t, x, groupOf(x.a), cx)),
      ...(open && idle ? [{ key: `i:${s.id}`, h: NOTE, build: () => h_flex().size_full().pl(29).items_center().text_size(11).text_color(t.dim).child(`+${idle} idle`) }] : []),
    ];
  }

  // The shown space in one line: what its agents do, in words. The tab list shows which.
  hereItem(t, row) {
    const c = { blocked: 0, working: 0, done: 0, idle: 0 };
    for (const x of row.agents) c[x.status]++;
    const words = [c.blocked && `${c.blocked} need${c.blocked === 1 ? "s" : ""} you`, c.done && `${c.done} done`, c.working && `${c.working} working`, c.idle && `${c.idle} idle`].filter(Boolean).join(", ") || "no agents";
    const mark = color(t, row.space.id);
    return { key: `h:${row.space.id}`, h: ROW, build: () => h_flex().size_full().items_center().gap(7).px(6).text_size(11).text_color(t.dim)
      .child(h_flex().size(16).flex_none().rounded(4).items_center().justify_center().bg(mark).text_color(markInk(mark)).text_size(9).font_semibold().child(initials(row.space.name)))
      .child(div().flex_1().min_w(0).truncate().child(`Here: ${words}`)) };
  }

  // Lines as they are now, for `profile`.
  items(t, { profile, peeking, shownId, needs }, cx) {
    const { rows: all, counts } = this.model(profile, needs);
    const here = peeking ? null : all.find(r => r.space.id === shownId), rows = all.filter(r => r !== here);
    const busy = rows.filter(r => r.agents.some(x => x.status !== "idle")).sort((x, y) => x.worst - y.worst || x.index - y.index);
    const quiet = rows.filter(r => !busy.includes(r));
    const items = [];
    if (peeking) {
      const p = profiles().find(x => x.id === profile);
      if (p) items.push({ key: `p:${p.id}`, h: 26, build: () => div().size_full().pb(2).child(h_flex().h(24).px(8).gap(6).items_center().rounded(6).bg(t.hover).text_size(10).text_color(t.muted)
        .child(h_flex().size(14).flex_none().rounded(4).items_center().justify_center().bg(p.color).text_color(markInk(p.color)).text_size(8).font_semibold().child(p.mark))
        .child(`Peeking at ${p.name}`)) });
    }
    if (here) items.push(this.hereItem(t, here));
    for (const r of busy) items.push(...this.spaceItems(t, r, peeking, cx));
    if (quiet.length) {
      const open = this.quietOpen;
      items.push({ key: "quiet", h: NOTE + 6, build: () => div().size_full().pt(6).child(h_flex().id("pulse-quiet").h(NOTE).px(6).gap(6).items_center().rounded(6).text_size(11).text_color(t.dim)
        .hover(e => e.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .on_click((_e, c) => { this.quietOpen = !this.quietOpen; localStorage.setItem("daily-side.pulse-quiet", String(this.quietOpen)); c.notify(); })
        .child(div().w(16).flex_none().text_center().child(open ? "−" : "+"))
        .child(`${quiet.length} ${quiet.length === 1 ? "space" : "spaces"} with nothing going on`)) });
      if (open) for (const r of quiet) items.push(...this.spaceItems(t, r, peeking, cx));
    }
    if (!items.length) items.push({ key: "empty", h: 28, build: () => h_flex().size_full().px(6).items_center().text_size(11).text_color(t.dim)
      .child(peeking ? "No agents in this profile" : "No other spaces in this profile") });
    return { items, counts };
  }

  // Works out what each line does this frame: arrive, leave, move or stay.
  // Arriving lines draw at height 0 for one frame and grow; leaving ones stay as ghosts that
  // shrink away; moved ones draw at their old place and glide. A new profile (peek, switch)
  // slides the whole list in from its side instead.
  animate(items, profile, open, cx) {
    const now = Date.now(), prev = this.layout ?? new Map(), first = !this.layout;
    const profileChanged = this.profile !== undefined && this.profile !== profile;
    const opening = open && this.wasOpen === false;
    this.profile = profile; this.wasOpen = open;

    if (profileChanged) {
      const ids = profiles().map(p => p.id);
      this.slideFrom = ids.indexOf(profile) > ids.indexOf(this.slideProfile ?? profile) ? SLIDE : -SLIDE;
      this.sliding = true;
      this.ghosts = new Map();
      cx.timer.after(16, c => { this.sliding = false; c.notify(); });
    }
    this.slideProfile = profile;

    // Ghosts for lines that went away (not on a profile change: the slide covers that).
    this.ghosts ??= new Map();
    const keys = new Set(items.map(i => i.key));
    if (!profileChanged && !first && open) {
      for (const [key, was] of prev) {
        if (keys.has(key) || this.ghosts.has(key)) continue;
        this.ghosts.set(key, { ...was, at: now, after: was.before });
        cx.timer.after(16, c => { const g = this.ghosts.get(key); if (g) { g.shrinking = true; c.notify(); } });
        cx.timer.after(EXIT + 40, c => { this.ghosts.delete(key); c.notify(); });
      }
    }
    for (const key of keys) this.ghosts.delete(key);

    // Lines plus ghosts, each ghost after the line it used to follow.
    const out = [...items];
    for (const [key, g] of this.ghosts) {
      const at = g.after ? out.findIndex(i => i.key === g.after) : -1;
      out.splice(at + 1, 0, { key, h: g.h, build: g.build, ghost: g });
    }

    const next = new Map(), plan = [];
    let y = 0, before = null, settle = false;
    out.forEach((item, i) => {
      const was = prev.get(item.key);
      let state = "stay";
      if (item.ghost) state = item.ghost.shrinking ? "gone" : "leaving";
      else if (!was && !first && !profileChanged && open) state = "arriving";
      else if (was && !profileChanged && Math.abs(was.y - y) > 0.5 && open) state = "moving";
      plan.push({ item, state, from: was ? was.y - y : 0, index: i });
      if (!item.ghost) { next.set(item.key, { y, h: item.h, build: item.build, before }); before = item.key; }
      if (state === "arriving" || state === "moving" || state === "leaving") settle = true;
      y += item.ghost?.shrinking ? 0 : item.h;
    });

    // After one frame the layout below holds the new places, so arriving lines take their
    // height and moved lines slide home.
    if (settle) cx.timer.after(16, c => c.notify());
    this.layout = next;
    return { plan, total: y, opening };
  }

  line(t, { item, state, from, index }, reveal) {
    const grow = state === "arriving" || state === "gone" ? 0 : item.h;
    const fade = state === "arriving" || state === "gone" || (reveal && !this.revealed) ? 0 : 1;
    const shift = state === "moving" ? from : 0;
    // Sliding a moved line uses no transition on the frame it jumps back to its old place.
    const slide = state === "moving" ? 0 : MOVE;
    const leaving = state === "gone" || state === "leaving";
    return div().id(`pulse-item-${item.key}`).flex_none().relative().overflow_hidden().w_full()
      .transition("height", { duration: leaving ? EXIT : ENTER, easing: leaving ? "ease-in" : "ease-out" })
      .transition("opacity", { duration: leaving ? EXIT : ENTER, easing: "ease-out", delay: reveal ? Math.min(index * STAGGER, STAGGER_MAX) : 0 })
      .transition("top", { duration: slide, easing: "ease-out" })
      .h(grow).opacity(fade).top(shift)
      .child(item.build());
  }

  // The whole section. `profile` is what it shows (the peeked one while peeking); `maxHeight` caps the list.
  render(t, { profile, active, shownId, needs, maxHeight, onHover }, cx) {
    const open = pulseOpen(), peeking = profile !== active, showOpen = open || peeking;
    const { items, counts } = this.items(t, { profile, peeking, shownId, needs }, cx);
    const { plan, total, opening } = this.animate(items, profile, showOpen, cx);
    // Opening: rows start transparent for one frame, then fade in one after another.
    if (opening) { this.revealed = false; this.openedAt = Date.now(); cx.timer.after(16, c => { this.revealed = true; c.notify(); }); }
    const reveal = Date.now() - (this.openedAt ?? 0) < 600;
    const { counts: all } = peeking ? this.model(active, needs) : { counts };
    const height = showOpen ? Math.min(total, maxHeight) : 0;
    const slid = this.sliding;
    return v_flex().id("pulse").flex_none()
      // The peek stays while the pointer is in here, so its agents can be clicked.
      .when(Boolean(onHover), e => e.on_hover((hovered, c) => onHover(hovered, c)))
      .border_t(1).border_color(t.border).mx(-12).px(12).pt(4).pb(4)
      .child(h_flex().id("pulse-heading").h(30).flex_none().items_center().gap(6).px(7).rounded(6).cursor_pointer()
        .text_color(t.muted).hover(e => e.bg(t.hover).text_color(t.foreground))
        .tooltip(open ? "Hide agents (⇧⌘A)" : "Show agents (⇧⌘A)")
        .on_mouse_down("left", (_e, c) => c.stop_propagation())
        .on_click((_e, c) => { togglePulse(); c.notify(); })
        .child(icon(showOpen ? "chevron-down" : "chevron-right", 11).text_color(t.dim))
        .child(div().text_size(11).font_semibold().text_color(t.foreground).child("Agents"))
        .child(h_flex().flex_1().min_w(0).justify_end().items_center().gap(8).children(this.counts(t, all)))
        .child(keycap(t, "⇧⌘A")))
      .child(div().id("pulse-clip").w_full().overflow_hidden()
        .transition("height", { duration: OPEN, easing: "ease-out" }).h(height)
        .child(v_flex().id("pulse-list").w_full().h(Math.min(total, maxHeight)).overflow_y_scrollbar().mode("hover").relative()
          .transition("left", { duration: slid ? 0 : PEEK, easing: "ease-out" })
          .transition("opacity", { duration: slid ? 0 : PEEK, easing: "ease-out" })
          .left(slid ? this.slideFrom : 0).opacity(slid ? 0 : 1)
          .children(plan.map(p => this.line(t, p, reveal)))));
  }
}
