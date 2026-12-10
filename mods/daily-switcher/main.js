// Arc/macOS-style Ctrl+Tab switcher. Tabs of the active profile, most recently used first.
// Hold Ctrl: Tab moves down, Shift+Tab up, arrows too, Enter opens, Esc cancels, releasing Ctrl opens.
// A tap shorter than 150 ms switches tabs without drawing.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, panes, spaces, run, theme, shared, setShared, props, closeOverlay, nextCommand } from "herdr";
import { activeProfile, profileOf } from "./profile.js";
import { color, initials, markInk } from "./space-mark.js";
import { rowLook, statusChip } from "./status.js";

// A tab's own name, else its title without the program prefix ("Pi-Bolt - ") or a leading index ("1 · ").
const clean = (s) => [...new Set((s || "").replace(/^\s*\d+\s*[·.:]\s*/, "").split("›").map((x) => x.trim().replace(/^(Pi-Bolt|Pi Bolt|Bolt|Pi|Claude Code|Claude|Codex|Gemini|OpenCode)\s+[-–·:]\s+/i, "")).filter(Boolean))].join(" › ");
const alpha = (c, a) => (/^#[0-9a-f]{6}$/i.test(c ?? "") ? c + a : c);
const DELAY = 150;
const MAX_ROWS = 9;
const shownTab = (sp) => sp.find((s) => s.active)?.tabs.find((t) => t.active)?.id;

export default class Switcher extends View {
  // `back` opens with the last entry selected (the ctrl-shift-tab entry point).
  back = false;

  init(_p, cx) {
    this.drawn = false;
    this.done = false;
    const sp = spaces(), current = shownTab(sp);
    this.current = current;
    this.items = this.build(sp, current);
    const first = this.items[0]?.tab.id === current && this.items.length > 1 ? 1 : 0;
    this.at = this.back && this.items.length ? this.items.length - 1 : first;
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(60, () => this.handle.focus());
    cx.timer.after(DELAY, (cx) => { this.drawn = true; this.handle.focus(); cx.notify(); });
    // While open, keys.json (section mod:<this mod>) turns the repeated Ctrl+Tab into
    // commands here instead of opening the switcher again.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "cancel") { this.cancel(); continue; }
        if (c === "next") this.move(1, cx);
        else if (c === "prev") this.move(-1, cx);
      }
    });
  }

  build(sp, current) {
    const prof = activeProfile();
    const all = [];
    for (const s of sp) {
      if (profileOf(s) !== prof) continue;
      for (const t of s.tabs) all.push({ tab: t, space: s });
    }
    const mru = shared("tabs.mru") ?? [];
    const rank = (id) => {
      if (id === current) return -1;
      const i = mru.indexOf(id);
      return i < 0 ? Infinity : i;
    };
    // The shown tab comes first even when MRU is stale; unranked tabs keep space/tab order.
    all.sort((a, b) => rank(a.tab.id) - rank(b.tab.id));
    const ag = agents(), ps = panes();
    return all.map(({ tab, space }) => {
      const a = ag.find((x) => x.tab === tab.id);
      const p = ps.find((x) => x.tab === tab.id && x.terminal) ?? ps.find((x) => x.tab === tab.id);
      const title = clean(a?.pane_name) || clean(a?.title) || clean(p?.name) || clean(p?.title);
      return {
        tab, space,
        name: tab.named ? clean(tab.name) || tab.name : (title || clean(tab.name) || tab.name),
        program: a?.program ?? p?.program ?? null,
      };
    });
  }

  open(cx) {
    if (this.done) return;
    this.done = true;
    const it = this.items[this.at];
    const sp = spaces();
    const target = it && sp.find((s) => s.id === it.space.id && profileOf(s) === activeProfile() && s.tabs.some((t) => t.id === it.tab.id));
    if (target) {
      const current = shownTab(sp), id = it.tab.id;
      if (!target.active) run("space.select", { id: target.id });
      run("tab.select", { id });
      if (id !== current) {
        // Explicit switches count immediately; daily-side only records tabs after a dwell.
        const alive = new Set(sp.flatMap((s) => s.tabs.map((t) => t.id)));
        const mru = shared("tabs.mru") ?? [];
        const recent = current ? [id, current] : [id];
        setShared("tabs.mru", [...recent, ...mru.filter((x) => !recent.includes(x) && alive.has(x))].slice(0, 50));
      }
    }
    closeOverlay(props().overlay);
  }

  cancel() {
    if (this.done) return;
    this.done = true;
    closeOverlay(props().overlay);
  }

  move(d, cx) {
    const n = this.items.length;
    if (!n) return;
    this.at = (this.at + d + n) % n;
    cx.notify();
  }

  key(e, cx) {
    const k = e.key;
    if (k === "escape") { this.cancel(); return; }
    if (e.modifiers.control && (k === "p" || k === "k")) { this.move(-1, cx); return; }
    if (e.modifiers.control && (k === "n" || k === "j")) { this.move(1, cx); return; }
    if (k === "tab") this.move(e.modifiers.shift ? -1 : 1, cx);
    else if (k === "down" || k === "right") this.move(1, cx);
    else if (k === "up" || k === "left") this.move(-1, cx);
    else if (k === "enter") this.open(cx);
    else if (k === "escape") this.cancel();
  }

  icon(t, it) {
    const pr = it.program;
    const c = t.foreground;
    if (pr?.icon) return pr.tint ? svg(pr.icon).size(16).flex_none().text_color(c) : image(pr.icon).size(16).flex_none();
    return div().size(16).flex_none().rounded(4).bg(t.raised);
  }

  mark(t, tab) {
    const since = tab.status === "working" ? tab.working_since ?? null : null;
    return tab.status === "idle" || !tab.status ? div().w(8).flex_none() : statusChip(t, tab.status, { since });
  }


  render(_cx) {
    const t = theme();
    const root = v_flex().id("switcher").track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .on_key_up((e, cx) => { if (e.key === "control") this.open(cx); })
      .on_modifiers_changed((e, cx) => { if (!e.modifiers.control) this.open(cx); });
    if (!this.drawn) return root.size_full();

    const n = this.items.length;
    const start = Math.max(0, Math.min(this.at - Math.floor(MAX_ROWS / 2), n - MAX_ROWS));
    const rows = this.items.slice(start, start + MAX_ROWS).map((it, j) => {
      const i = start + j, sel = i === this.at;
      const blocked = it.tab.status === "blocked";
      const fill = color(t, it.space.id);
      const number = !it.tab.named && /^\d+$/.test(it.tab.name) ? it.tab.name : null;
      const bare = it.name.endsWith(` - ${it.space.name}`) ? it.name.slice(0, -(it.space.name.length + 3)).trim() : it.name;
      const title = number && it.name === it.space.name ? `Tab ${number}` : bare || it.name;
      const here = it.tab.id === this.current;
      return rowLook(h_flex().id(`sw-${i}`).items_center().gap(10).h(40).px(8).rounded(8), t, { selected: sel, blocked })
        .on_click((_e, cx) => { this.at = i; this.open(cx); })
        .child(h_flex().w(124).flex_none().gap(8).items_center().tooltip(it.space.name)
          .child(h_flex().size(22).flex_none().rounded(6).items_center().justify_center()
            .bg(fill).text_color(markInk(fill)).font_semibold().text_size(10).child(initials(it.space.name)))
          .child(div().min_w(0).truncate().text_size(12).text_color(t.muted).child(it.space.name)))
        .child(this.icon(t, it))
        .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).when(sel, (el) => el.font_medium()).child(title))
        .when(here, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("current")))
        .child(this.mark(t, it.tab));
    });

    return div().w(524).px(32).pt(32).pb(44).child(v_flex().id("switcher").track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .on_key_up((e, cx) => { if (e.key === "control") this.open(cx); })
      .on_modifiers_changed((e, cx) => { if (!e.modifiers.control) this.open(cx); })
      .w(460).p(6).gap(2).rounded(12).bg(t.popover).border(1).border_color(t.border).shadow_lg()
      .children(rows.length ? rows : [div().p(12).text_size(13).text_color(t.dim).child("No tabs")])
      .child(div().pt(8).pb(4).text_size(11).text_color(t.dim).text_center()
        .child("Hold Ctrl and press Tab to move · let go to open")));
  }
}
