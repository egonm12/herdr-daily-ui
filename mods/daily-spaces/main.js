// Ctrl+` space switcher, same mechanics as daily-switcher (the tab switcher).
// Hold Cmd: ] moves down, [ up, arrows too, Enter opens, Esc cancels, releasing Cmd opens.
// A tap shorter than 150 ms jumps to the previous space and never draws.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, panes, spaces, run, theme, shared, props, closeOverlay, nextCommand } from "herdr";
import { activeProfile, profileOf } from "./profile.js";
import { color, initials, markInk } from "./space-mark.js";
import { doneBadge, rowLook, statusChip } from "./status.js";

const DELAY = 150;
const MAX_ROWS = 8;
const STRONG = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
// A tab's own name, else its title without the program prefix ("Pi-Bolt - ") or a leading index ("1 · ").
const clean = (s) => [...new Set((s || "").replace(/^\s*\d+\s*[·.:]\s*/, "").split("›").map((x) => x.trim().replace(/^(Pi-Bolt|Pi Bolt|Bolt|Pi|Claude Code|Claude|Codex|Gemini|OpenCode)\s+[-–·:]\s+/i, "")).filter(Boolean))].join(" › ");
const alpha = (c, a) => (/^#[0-9a-f]{6}$/i.test(c ?? "") ? c + a : c);


const age = (ms) => {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
};

export default class SpaceSwitcher extends View {
  // `back` opens with the last entry selected (the ctrl-shift-` entry point).
  back = false;

  init(_p, cx) {
    this.drawn = false;
    this.done = false;
    this.items = this.build();
    this.at = this.items.length < 2 ? 0 : this.back ? this.items.length - 1 : 1;
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(60, () => this.handle.focus());
    cx.timer.after(DELAY, (cx) => { this.drawn = true; this.handle.focus(); cx.notify(); });
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "cancel") { this.cancel(); continue; }
        if (c === "next") this.move(1, cx);
        else if (c === "prev") this.move(-1, cx);
      }
    });
  }

  build() {
    const prof = activeProfile();
    const mru = shared("spaces.mru") ?? [];
    const all = spaces().filter((s) => profileOf(s) === prof);
    const rank = (id) => { const i = mru.indexOf(id); return i < 0 ? Infinity : i; };
    // Stable sort: spaces not in the mru keep spaces() order at the end.
    all.sort((a, b) => rank(a.id) - rank(b.id));
    const colors = shared("space.colors") ?? {};
    const ag = agents(), ps = panes();
    const tabName = (tab) => {
      if (tab.named) return clean(tab.name) || tab.name;
      const a = ag.find((x) => x.tab === tab.id);
      const p = ps.find((x) => x.tab === tab.id && x.terminal) ?? ps.find((x) => x.tab === tab.id);
      return clean(a?.pane_name) || clean(a?.title) || clean(p?.name) || clean(p?.title) || clean(tab.name) || tab.name;
    };
    return all.map((space) => {
      const blocked = space.tabs.find((t) => t.status === "blocked");
      const first = space.tabs.find((t) => ag.some((x) => x.tab === t.id)) ?? space.tabs[0];
      const say = blocked ? tabName(blocked) : first ? tabName(first) : "";
      const ws = space.tabs.map((t) => t.working_since).filter((x) => x != null);
      const ch = space.tabs.map((t) => t.changed_at).filter((x) => x != null);
      return {
        space, say,
        fill: color(theme(), space.id),
        workingSince: ws.length ? Math.min(...ws) : null,
        changed: ch.length ? Math.max(...ch) : null,
      };
    });
  }

  open() {
    if (this.done) return;
    this.done = true;
    const it = this.items[this.at];
    const target = it && spaces().find(s => s.id === it.space.id && profileOf(s) === activeProfile());
    if (target && !target.active) run("space.select", { id: target.id });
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
    if (k === "[") { this.move(-1, cx); return; }
    if (k === "]") { this.move(1, cx); return; }
    if (k === "~") this.move(-1, cx);
    else if (k === "`" || k === "grave" || k === "backquote") this.move(e.modifiers.shift ? -1 : 1, cx);
    else if (k === "down" || k === "right") this.move(1, cx);
    else if (k === "up" || k === "left") this.move(-1, cx);
    else if (k === "enter") this.open();
    else if (k === "escape") this.cancel();
  }

  pill(t, it) {
    const st = it.space.status;
    if (st === "done") return doneBadge(t, agents().filter(a => a.space === it.space.id && a.status === "done").length || 1);
    if (st === "blocked" || st === "working") return statusChip(t, st, { since: it.workingSince });
    if (st === "idle" && it.changed) return div().flex_none().text_size(11).text_color(t.dim).child(`${age(Date.now() - it.changed)} ago`);
    return div().flex_none();
  }


  render(_cx) {
    const t = theme();
    const root = () => v_flex().id("space-switcher").track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .on_key_up((e) => { if (e.key === "platform" || e.key === "cmd" || e.key === "meta") this.open(); })
      .on_modifiers_changed((e) => { if (!e.modifiers.platform) this.open(); });
    if (!this.drawn) return root().size_full();

    const n = this.items.length;
    const start = Math.max(0, Math.min(this.at - Math.floor(MAX_ROWS / 2), n - MAX_ROWS));
    const rows = this.items.slice(start, start + MAX_ROWS).map((it, j) => {
      const i = start + j, sel = i === this.at;
      const blocked = it.space.status === "blocked";
      return rowLook(h_flex().id(`ssw-${i}`).items_center().gap(10).h(40).px(8).rounded(8), t, { selected: sel, blocked })
        .on_click((_e) => { this.at = i; this.open(); })
        .child(h_flex().size(22).flex_none().rounded(6).bg(it.fill).items_center().justify_center()
          .text_size(10).font_semibold().text_color(markInk(it.fill)).child(initials(it.space.name)))
        .child(div().w(124).flex_none().truncate().text_size(13).font_medium().text_color(t.foreground).child(it.space.name))
        .child(div().flex_1().truncate().text_size(12).text_color(t.muted).child(it.say === it.space.name ? "" : it.say.endsWith(` - ${it.space.name}`) ? it.say.slice(0, -(it.space.name.length + 3)) : it.say))
        .child(this.pill(t, it));
    });

    return root().w(560).p(6).gap(2).rounded(12).bg(t.popover).border(1).border_color(t.border).shadow_lg()
      .children(rows.length ? rows : [div().p(12).text_size(13).text_color(t.dim).child("No spaces")])
      .child(div().pt(8).pb(4).text_size(11).text_color(t.dim).text_center()
        .child("Hold ⌘ and press ] to move · let go to open · tap ⌘] for the previous space"));
  }
}
