// One status language for every daily surface: sidebar tabs, agents list, both switchers, inbox.
// Keep this module identical in daily-side, daily-inbox, daily-switcher(-back), daily-spaces(-back) and daily-pane.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";

// A spinner with a fading trail: spin() runs at about 30 fps, and the trail hides the steps.
const SPIN = "mods/daily-side/spinner.svg";
const CHECK = "mods/workspace-chrome/check.svg";

export const tint = (c, a) => (/^#[0-9a-f]{6}$/i.test(c ?? "") ? c + a : c);

// Minutes since `since` (ms or s), as "4m", "2h", or "" when unknown.
export const elapsed = (since) => {
  if (since == null) return "";
  const ms = since < 1e12 ? since * 1000 : since;
  const m = Math.max(1, Math.floor((Date.now() - ms) / 60000));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h`;
};

// The spinner every surface uses for "working".
export const spinner = (t, size = 12) => svg(SPIN).size(size).flex_none().text_color(t.working).spin(1000);

// A status chip. `compact` drops the label where a row is narrow.
//   blocked: a filled chip, the only status that asks for attention
//   working: spinner plus elapsed time, no fill
//   done:    a filled dot (unread news), the partner of idle's hollow ring; plus "Done" when not compact
//   idle:    a hollow ring (an agent is there, waiting for you to type)
export function statusChip(t, status, { since = null, compact = false } = {}) {
  const base = () => h_flex().flex_none().items_center().gap(4).h(20).text_size(11).font_medium();
  if (status === "blocked") return base().px(compact ? 6 : 8).rounded_full().bg(t.blocked).text_color(t.background)
    .child(div().size(6).flex_none().rounded_full().bg(t.background)).when(!compact, (e) => e.child("Needs you"));
  if (status === "working") {
    const time = elapsed(since);
    return base().text_color(t.working).child(spinner(t)).when(!compact, (e) => e.child(time || "Working"));
  }
  if (status === "done") return base().gap(2).text_color(t.done)
    .child(h_flex().w(14).h(20).flex_none().items_center().justify_center().child(div().size(7).rounded_full().bg(t.done)))
    .when(!compact, (e) => e.child("Done"));
  if (status === "idle") return h_flex().flex_none().w(14).h(20).items_center().justify_center()
    .child(div().size(7).rounded_full().border(1.5).border_color(t.idle ?? t.dim));
  return div().flex_none();
}

// Unread finishes on a row that stands for several agents (a space): the same filled dot, no number.
export function doneBadge(t, count) {
  return count ? statusChip(t, "done", { compact: true }) : div().flex_none();
}

// Row treatments shared by lists: selected (keyboard or active) and blocked.
export const rowLook = (el, t, { selected = false, blocked = false, outline = false } = {}) => el
  .when(selected, (e) => e.bg(t.selected))
  .when(outline, (e) => e.border(1).border_color(selected ? t.accent : "#00000000"))
  .when(blocked, (e) => e.bg(tint(t.blocked, selected ? "24" : "14")).border(1).border_color(tint(t.blocked, "66")));
