// An image in a dialog over the window. link.js opens it with props { image, path }; a program
// that can't pass props (pi's image-links extension) writes REQUEST and runs `mod.open`.
// Esc or a click beside the dialog closes it. Zoom: pinch, Cmd-scroll, + / - / 0, the header
// buttons, or click the image to switch between fit and 100%. Scroll to pan when zoomed in.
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
    this.scale = null; // null: fit the dialog; else image px per logical px
    this.focus = cx.focus_handle();
    if (checking()) return;
    this.focus.focus();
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

  fitScale() {
    const zoom = Number(settings()?.zoom) || 1, box = this.box;
    if (!this.pixels || !box) return null;
    const room = { w: box.width / zoom - 24, h: box.height / zoom - 24 - 8 - HEADER };
    const s = Math.min(2, room.w / this.pixels.w, room.h / this.pixels.h);
    return s > 0 ? s : null;
  }

  // Multiply the current scale; back near the fit size snaps to fit.
  zoomBy(factor, cx) {
    const fit = this.fitScale();
    if (!fit) return;
    const from = this.scale ?? fit;
    let to = Math.max(Math.min(fit, 0.05), Math.min(16, from * factor));
    if (Math.abs(to - fit) / fit < 0.03) to = fit;
    this.setScale(to === fit ? null : to, from, cx);
  }

  setScale(next, _from, cx) {
    this.scale = next;
    cx.notify();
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
      this.pixels ? button("zoom-out", "−", (_e, cx) => this.zoomBy(1 / 1.25, cx)) : null,
      this.pixels ? button("zoom-fit", this.scale ? `${Math.round(this.scale * 100)}%` : "Fit", (_e, cx) => this.setScale(this.scale ? null : 1, null, cx)) : null,
      this.pixels ? button("zoom-in", "+", (_e, cx) => this.zoomBy(1.25, cx)) : null,
      path ? button("open", "Open", () => exec("open", [path])) : null,
      path ? button("reveal", "Show in Finder", () => exec("open", ["-R", path])) : null,
      button("close", "×", close),
    ].filter(Boolean));
    // Fit inside the dialog without stretching, at most twice its pixel size (a Retina screenshot
    // at its on-screen size); zoomed, the image scrolls inside the body.
    const fit = this.fitScale(), scale = this.scale ?? fit;
    let picture = null;
    if (this.image && this.pixels && scale) {
      picture = image(this.image).flex_none().w(Math.floor(this.pixels.w * scale)).h(Math.floor(this.pixels.h * scale));
    }
        const wrap = picture
      ? div().id("picture").flex_none().m_auto().cursor_pointer()
          .on_click((e, cx) => this.setScale(this.scale ? null : (fit && fit >= 1 ? 2 : 1), null, cx))
          .child(picture)
      : "";
    const body = this.image
      ? div().id("body").flex_1().min_h(0).w_full().flex().overflow_scrollbar()
          .on_scroll_wheel((e, cx) => {
            if (!e.modifiers?.platform && !e.modifiers?.control) return;
            cx.stop_propagation();
            this.zoomBy(Math.exp(-(e.delta?.y ?? 0) / 300), cx);
          })
          .on_pinch((e, cx) => this.zoomBy(1 + (e.delta ?? 0), cx))
          .child(wrap)
      : div().flex_1().text_size(12).text_color(t.muted).child(this.missing ? "Image not found" : "");
    return v_flex().id("root").on_size_change((size, cx) => { this.box = size; cx.notify(); }).track_focus(this.focus)
      .on_key_down((e, cx) => {
        const k = e.key_char ?? e.key;
        if (k === "+" || k === "=") this.zoomBy(1.25, cx);
        else if (k === "-") this.zoomBy(1 / 1.25, cx);
        else if (k === "0") this.setScale(null, null, cx);
        else if (k === "1") this.setScale(1, null, cx);
      })
      .size_full().bg(t.surface).p(12).gap(8).children([header, body]);
  }
}
