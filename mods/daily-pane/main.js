import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { statusChip } from "./status.js";
import { panes, props, run, spaces, theme, home } from "herdr";

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

function programInk(theme, background) {
  const rgb = [1, 3, 5].map(i => parseInt(background.slice(i, i + 2), 16));
  const linear = channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  const black = (light + 0.05) / 0.05;
  const white = 1.05 / (light + 0.05);
  const ink = black >= white ? 0 : 255;
  const mix = weight => "#" + rgb.map(channel =>
    Math.round(channel + (ink - channel) * weight).toString(16).padStart(2, "0")
  ).join("");
  const foreground = mix(1);
  return {
    ...theme, foreground, muted: foreground, dim: mix(0.78), hover: mix(0.12),
    accent: foreground, working: foreground, blocked: foreground, done: foreground,
  };
}

export default class Pane extends View {
  init() { this.hovered = false; }

  button(t, id, icon, command, args) {
    return div()
      .id(id)
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        // Closing the last pane of a space's last tab would close the space: open a fresh tab first.
        if (command === "pane.close") {
          const me = panes().find((p) => p.pane === args.pane);
          const space = me && spaces().find((s) => s.tabs.some((tab) => tab.id === me.tab));
          if (space && space.tabs.length === 1 && panes().filter((p) => p.tab === me.tab).length === 1)
            run("tab.new", { space: space.id, ...(me.cwd ? { folder: me.cwd } : {}) });
        }
        run(command, args);
      })
      .child(svg(`mods/pane/${icon}.svg`).size(14));
  }

  render(cx) {
    const pane = props()?.pane;
    const all = panes();
    const p = all.find(p => p.pane === pane);
    if (!p) return div();
    const base = theme();
    const background = p.program_background;
    const t = background ? programInk(base, background) : base;
    // A program that sets no title leaves the terminal's address ("t16"): that isn't a name.
    const title = p.title && p.title !== p.terminal && !/^t\d+$/.test(p.title) ? p.title : null;
    const name = p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || title || p.program?.name || "terminal";
    const pic = icon(p.program, 14, p.focused ? t.foreground : t.dim);
    const st = p.status;
    // Forget the faded-in status once the chip is gone, so it fades in again next time.
    if (!(st === "working" || st === "blocked" || st === "done")) this.chipSeen = null;
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(14)
      .gap(8)
      .items_center()
      .when(!background, el => el.bg(t.background))
      .relative()
      // The focused pane of a split tab carries an accent line under its header.
      .when(p.focused && panes().filter(x => x.tab === p.tab).length > 1,
        el => el.child(div().absolute().left(0).right(0).bottom(0).h(2).bg(t.accent)))
      .text_size(13)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(div().flex_none().opacity(p.focused || background ? 1 : 0.6).child(pic)))
      .child(div().flex_none().truncate().max_w(260).font_medium().text_color(p.focused ? t.foreground : t.muted).child(name))
      .when(p.zoomed, el => el.child(h_flex().id(`ph-zoomed-${pane}`).flex_none().h(20).px(7).gap(5).items_center().rounded(6)
        .bg(t.accent + "24").text_size(11).font_medium().text_color(t.accent).cursor_pointer()
        .hover(s => s.bg(t.accent + "38")).tooltip("Show all panes")
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane.zoom", { pane }); })
        .child(svg("mods/pane/unzoom.svg").size(12))
        .child(`Zoomed · ${all.filter(o => o.tab === p.tab).length} panes`)))
      .child(div().flex_1().truncate().text_color(t.dim).child(p.branch ? `${folder(p.cwd)} · ${p.branch}` : folder(p.cwd)))
      .when(st === "working" || st === "blocked" || st === "done", el => {
        // Fade the chip in: the first render draws it clear, a moment later it is raised to full opacity.
        // Status.js stays untouched, so the fade lives on a wrapper here.
        const seen = this.chipSeen === st;
        if (!seen) cx.timer.after(30, (c) => { this.chipSeen = st; c.notify(); });
        return el.child(div().id(`ph-chip-${pane}`).flex_none()
          .transition("opacity", { duration: 150, easing: "ease-out" })
          .opacity(seen ? 1 : 0)
          .child(statusChip(t, st, { compact: st !== "blocked" })));
      })
      // The buttons are always rendered. Their group grows from width 0 to full width on hover, so the
      // folder text never jumps. At width 0 with overflow hidden they cannot be clicked.
      // Full width: 4 buttons of 20px (14px icon plus 3px padding each side) and 3 gaps of 8px.
      .child(h_flex().id(`ph-buttons-${pane}`).flex_none().h(20).gap(8).items_center().overflow_hidden()
        .transition("width", { duration: 150, easing: "ease-out" })
        .transition("opacity", { duration: 150, easing: "ease-out" })
        .w(this.hovered ? 104 : 0).opacity(this.hovered ? 1 : 0)
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })));
  }
}
