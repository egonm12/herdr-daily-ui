// An image in a dialog over the window. link.js opens it with props { image, path }; a program
// that can't pass props (pi's image-links extension) writes REQUEST and runs `mod.open`.
// Esc or a click beside the dialog closes it.
import { View, div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, theme, props, settings, closeOverlay, exec, checking, readTextFile } from "herdr";
import { stage, REQUEST } from "./stage.js";

const HEADER = 28;

export default class DailyImageView extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.image = p.image ?? null;
    this.path = p.path ?? null;
    this.size = null;
    this.missing = false;
    if (checking()) return;
    cx.spawn(async (cx) => {
      if (!this.image) {
        let request = null;
        try { request = JSON.parse((await readTextFile(`${appHome()}/${REQUEST}`)) ?? "null"); } catch {}
        // A request older than a minute is left over, not the click that opened this.
        if (request?.path && Date.now() - (request.at ?? 0) < 60000) {
          this.path = request.path;
          this.image = await stage(request.path);
        }
        this.missing = !this.image;
        cx.notify();
      }
      if (!this.path) return;
      const r = await exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", this.path], { timeout: 5000 });
      const w = r.stdout?.match(/pixelWidth:\s*(\d+)/)?.[1], h = r.stdout?.match(/pixelHeight:\s*(\d+)/)?.[1];
      if (w && h) {
        this.pixels = { w: +w, h: +h };
        this.size = `${w} × ${h}`;
        cx.notify();
      }
    });
  }

  render(_cx) {
    const t = theme(), p = props() ?? {}, path = this.path;
    const close = () => closeOverlay(p.overlay);
    const button = (id, label, action) =>
      div().id(id).px(8).py(4).rounded(6).text_size(12).text_color(t.muted).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(action)
        .child(label);
    const header = h_flex().items_center().gap(8).children([
      div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(t.foreground).child(path?.split("/").at(-1) ?? "Image"),
      div().text_size(11).text_color(t.dim).child(this.size ?? ""),
      path ? button("open", "Open", () => exec("open", [path])) : null,
      path ? button("reveal", "Show in Finder", () => exec("open", ["-R", path])) : null,
      button("close", "×", close),
    ].filter(Boolean));
    // Fit inside the dialog without stretching, at most twice its pixel size (a Retina screenshot at its on-screen size).
    const zoom = Number(settings()?.zoom) || 1, box = this.box;
    let picture = null;
    if (this.image && this.pixels && box) {
      const room = { w: box.width / zoom - 24, h: box.height / zoom - 24 - 8 - HEADER };
      const scale = Math.min(2, room.w / this.pixels.w, room.h / this.pixels.h);
      if (scale > 0) picture = image(this.image).w(Math.floor(this.pixels.w * scale)).h(Math.floor(this.pixels.h * scale));
    }
    const body = this.image
      ? div().flex_1().min_h(0).w_full().flex().items_center().justify_center().child(picture ?? "")
      : div().flex_1().text_size(12).text_color(t.muted).child(this.missing ? "Image not found" : "");
    return v_flex().id("root").on_size_change((size, cx) => { this.box = size; cx.notify(); }).size_full().bg(t.surface).p(12).gap(8).children([header, body]);
  }
}
