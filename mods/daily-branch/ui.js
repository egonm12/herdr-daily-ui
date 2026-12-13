// Small building blocks for the Branch panel, in the daily scale: radii 4/6/8/12,
// text 9..15, gaps 2..12. Statuses reuse status.js (spinner, check).
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spinner, tint } from "./status.js";

export const ico = (name, size = 14, color = null) => {
  const s = svg(`mods/daily-branch/${name}.svg`).size(size).flex_none();
  return color ? s.text_color(color) : s;
};

const PALETTE = ["#4fd1bf", "#f0b44c", "#b5a2ce", "#96b2d7", "#e58f8f", "#8fcf8f", "#d9a066"];
export const avatarColor = (login) => {
  let h = 0;
  for (const c of String(login)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
};

// Status of a reviewer rings their avatar: red changes requested, green approved.
export function avatar(t, login, st = null, size = 18) {
  const ring = st === "changes" ? t.blocked : st === "approved" ? t.ansi2 : null;
  const inner = div().size(size).flex_none().rounded_full().flex().items_center().justify_center().bg(avatarColor(login))
    .text_size(9).font_semibold().text_color("#1d1b17").child(String(login || "?")[0].toUpperCase());
  return div().flex_none().rounded_full().p(1.5).border(1.5).border_color(ring ?? t.surface).bg(t.surface).tooltip(`${login}${st ? `: ${st}` : ""}`).child(inner);
}

// kind: neutral | acc | ok | done | work | blocked (the only filled one)
export function pill(t, text, kind = "neutral") {
  const color = { neutral: t.muted, acc: t.accent, ok: t.ansi2, done: t.done, work: t.working, blocked: t.background }[kind];
  const el = h_flex().flex_none().h(18).px(7).items_center().rounded_full().text_size(10).font_medium().text_color(color).child(text);
  return kind === "blocked" ? el.bg(t.blocked) : el.border_1().border_color(kind === "neutral" ? t.input : tint(color, "66")).bg(tint(color, kind === "neutral" ? "00" : "14"));
}

export function ibtn(t, id, name, tip, onClick, { spin = false, size = 14 } = {}) {
  const icon = ico(name, size);
  return div().id(id).size(24).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer().text_color(t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).on_click((_e, cx) => onClick(cx))
    .child(spin ? icon.spin(900) : icon);
}

export function btn(t, id, label, onClick, { primary = false, icon = null, disabled = false, spin = false } = {}) {
  const el = h_flex().id(id).h(24).px(8).gap(4).flex_none().items_center().rounded(6).text_size(11).font_medium().border_1()
    .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.surface).text_color(primary ? t.solid_foreground : t.foreground);
  if (disabled) return el.opacity(0.5).child(label);
  const ic = icon ? (spin ? ico(icon, 12).spin(900) : ico(icon, 12)) : null;
  return el.cursor_pointer().hover((s) => s.bg(primary ? t.solid : t.hover)).on_click((_e, cx) => onClick(cx))
    .when(Boolean(ic), (e) => e.child(ic)).child(label);
}

export function section(t, { id, title, summary = [], folded, onToggle, body }) {
  return v_flex().w_full().flex_none()
    .child(h_flex().id(`sec-${id}`).h(30).px(12).gap(6).items_center().cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => onToggle(cx))
      .child(ico(folded ? "chevright" : "chevron", 12, t.dim))
      .child(div().text_size(12).font_medium().child(title))
      .child(div().flex_1())
      .children(summary.map((s) => div().text_size(10).text_color(s.color ?? t.dim).child(s.text))))
    .when(!folded, (e) => e.child(v_flex().w_full().px(6).pb(6).gap(1).children(body)));
}

export const row = (t, id) => h_flex().id(id).w_full().min_h(26).px(6).gap(8).items_center().rounded(6).text_size(12);
export const dim = (t, text, size = 11) => div().text_size(size).text_color(t.dim).child(text);
export const add = (t, n) => div().flex_none().text_size(11).text_color(t.ansi2).child(`+${n}`);
export const del = (t, n) => div().flex_none().text_size(11).text_color(t.ansi1).child(`−${n}`);

// "mods/daily-branch/" dim, "main.js" in full.
export function filePath(t, path) {
  const i = path.lastIndexOf("/");
  return h_flex().flex_1().min_w(0).overflow_hidden().tooltip(path).child(div().min_w(0).truncate().text_color(t.dim).child(i < 0 ? "" : path.slice(0, i + 1))).child(div().flex_none().child(path.slice(i + 1)));
}

export function statusIcon(t, st) {
  if (st === "fail") return div().size(12).flex_none().flex().items_center().justify_center().rounded_full().bg(t.blocked).child(ico("x", 8, t.background));
  if (st === "run") return spinner(t, 12);
  if (st === "pass") return ico("check", 12, t.ansi2);
  return div().size(8).flex_none().rounded_full().border(1.5).border_color(t.idle ?? t.dim);
}

export function banner(t, { icon, tintColor = null, children }) {
  return h_flex().mx(12).mt(8).px(10).py(8).gap(8).items_start().rounded(8).bg(t.canvas).border_1().border_color(tintColor ? tint(tintColor, "66") : t.input)
    .text_size(11).child(ico(icon, 14, tintColor ?? t.muted)).child(v_flex().flex_1().min_w(0).gap(4).children(children));
}
