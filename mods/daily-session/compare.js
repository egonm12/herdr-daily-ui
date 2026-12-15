import { View, div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";

export default class Compare extends View {
  init() { this.position = 50; this.focus = this.focus_handle(); }
  render() {
    const p = props(), t = theme(), [left, right] = p.shots;
    const close = () => closeOverlay(p.overlay);
    const pane = shot => div().absolute().inset_0().child(image(shot.image).w_full().h_full().object_fit("cover"));
    return v_flex().id("daily-session-compare").size_full().p(12).gap(8).track_focus(this.focus).on_key_down((event, cx) => {
      if (event.keystroke === "left") { this.position = Math.max(0, this.position - 2); cx.notify(); }
      if (event.keystroke === "right") { this.position = Math.min(100, this.position + 2); cx.notify(); }
      if (event.keystroke === "escape") close();
    }).children([
      h_flex().items_center().gap(8).child(div().flex_1().text_size(12).child(`${left.title} · ${left.date ?? ""} / ${right.date ?? ""}`)).child(div().text_size(11).cursor_pointer().on_click((_e,cx)=>{p.shots.reverse();cx.notify();}).child("Wissel")),
      div().id("compare-slider").relative().flex_1().min_h(0).overflow_hidden().rounded(6).on_mouse_down("left",(_e,cx)=>{this.focus.focus();this.position=Math.max(0,Math.min(100,this.position+1));cx.notify();}).on_mouse_move((event,cx)=>{if(event.pressed_button==="left"){this.position=Math.max(0,Math.min(100,event.local_position.x/event.bounds.size.width*100));cx.notify();}}).children([
        pane(right), div().absolute().inset_0().overflow_hidden().w(`${this.position}%`).child(image(left.image).w_full().h_full().object_fit("cover")),
        div().absolute().top_0().bottom_0().left(`${this.position}%`).w(1).bg(t.accent)
      ]),
      h_flex().justify_between().text_size(10).text_color(t.dim).children([div().child(left.date ?? "Voor"),div().child("← / →"),div().child(right.date ?? "Na")])
    ]);
  }
}
