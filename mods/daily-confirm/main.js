// Asks before something destructive, e.g. "Close space?". Opened as a
// dialog with props { title, detail, command: { name, args } }.
// Enter confirms (runs the command), Esc cancels.
// Draws its own card like daily-switcher (frame: "none"): the caller opens it
// 64 px wider and 76 px taller than the card (32 margin left/right/top, 44 bottom
// for the shadow), e.g. width 444, height 240 for a 380 x 164 card.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, theme } from "herdr";

export default class Confirm extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  yes() {
    const p = props();
    closeOverlay(p.overlay);
    for (const c of p.commands ?? [p.command]) run(c.name, c.args ?? {});
  }

  render(cx) {
    const t = theme();
    const p = props() ?? {};
    const button = (id, label, shortcut, bg, fg, onClick) =>
      h_flex().id(id).h(32).px(12).gap(8).items_center().rounded(8).border_1().border_color(id === "no" ? t.input : bg).bg(bg).text_color(fg).cursor_pointer().hover((s) => s.opacity(0.88)).on_click(onClick)
        .child(label).child(div().px(4).rounded(4).border_1().border_color(fg).text_size(10).child(shortcut));
    return div().size_full().px(32).pt(32).pb(44).child(v_flex()
      .id("confirm")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "enter") this.yes();
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.stop_propagation();
      })
      .size_full()
      .min_h(0)
      .p(18)
      .gap(12)
      .rounded(12)
      .bg(t.popover)
      .border(1)
      .border_color(t.border)
      .shadow_lg()
      .text_size(13)
      .child(div().text_size(15).font_semibold().text_color(t.foreground).child(p.title ?? "Are you sure?"))
      .child(div().flex_1().min_h(0).overflow_y_scrollbar().text_color(t.muted).child(p.detail ?? ""))
      .child(
        h_flex()
          .justify_end()
          .gap(8)
          .text_size(12)
          .child(button("no", "Cancel", "Esc", t.raised, t.foreground, () => closeOverlay(props().overlay)))
          .child(button("yes", "Confirm", "Enter", t.solid, t.solid_foreground, () => this.yes())),
      ));
  }
}
