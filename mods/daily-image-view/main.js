// The image a Cmd-click on a terminal link opened (see link.js), in a dialog over the window.
// Esc or a click beside the dialog closes it.
import { View, div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, props, closeOverlay, exec, checking } from "herdr";

export default class DailyImageView extends View {
  init(_props, cx) {
    this.size = null;
    const p = props() ?? {};
    if (checking() || !p.path) return;
    cx.spawn(async (cx) => {
      const r = await exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", p.path], { timeout: 5000 });
      const w = r.stdout?.match(/pixelWidth:\s*(\d+)/)?.[1], h = r.stdout?.match(/pixelHeight:\s*(\d+)/)?.[1];
      if (w && h) {
        this.size = `${w} × ${h}`;
        cx.notify();
      }
    });
  }

  render(_cx) {
    const t = theme(), p = props() ?? {};
    const close = () => closeOverlay(p.overlay);
    const button = (id, label, action) =>
      div().id(id).px(8).py(4).rounded(6).text_size(12).text_color(t.muted).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(action)
        .child(label);
    const header = h_flex().items_center().gap(8).children([
      div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(t.foreground).child(p.path?.split("/").at(-1) ?? "Image"),
      div().text_size(11).text_color(t.dim).child(this.size ?? ""),
      p.path ? button("open", "Open", () => exec("open", [p.path])) : null,
      p.path ? button("reveal", "Show in Finder", () => exec("open", ["-R", p.path])) : null,
      button("close", "×", close),
    ].filter(Boolean));
    const body = p.image
      ? div().flex_1().min_h(0).w_full().child(image(p.image).w_full().h_full())
      : div().flex_1().text_size(12).text_color(t.muted).child("No image");
    return v_flex().size_full().bg(t.surface).p(12).gap(8).children([header, body]);
  }
}
