import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { dayLabel, firstLine, timeLabel } from "./transcript.js";

export function timelineRows({ turns, shots, expanded, setExpanded, openShot, t, agentStatus }) {
  const rows = [h_flex().id("session-now").items_center().gap(8).pb(8).child(div().w(3).h(3).rounded_full().bg(t.accent)).child(div().text_size(11).font_medium().text_color(t.foreground).child(`Nu · ${timeLabel(Date.now())}`))];
  let previous = null, lastDay = null;
  for (const turn of [...turns].reverse()) {
    const at = Date.parse(turn.timestamp) || 0;
    const day = dayLabel(at);
    if (day !== lastDay) { rows.push(div().py(5).text_size(10).font_medium().text_color(t.dim).child(day)); lastDay = day; }
    if (previous && previous - at >= 600000) {
      const minutes = Math.round((previous - at) / 60000);
      rows.push(h_flex().id(`pause-${turn.id}`).items_center().gap(7).py(4).text_size(10).text_color(t.dim).children([
        svg("mods/daily-session/zigzag.svg").size(30, 8).flex_none(), div().child(`(${minutes}m)`)
      ]));
    }
    previous = at;
    const open = expanded === turn.id;
    const isPerson = turn.role === "user";
    const line = turn.role === "compaction" ? "Gesprek samengevat" : firstLine(turn.text) || (turn.work ? "Werk uitgevoerd" : "Bericht zonder tekst");
    rows.push(h_flex().id(`turn-${turn.id}`).items_start().gap(8).py(6).border_b_1().border_color(t.border).on_click((_event, cx) => { setExpanded(open ? null : turn.id); cx.notify(); }).children([
      v_flex().w(34).flex_none().items_center().gap(3).child(div().w(1).flex_1().bg(turn.role === "assistant" && agentStatus === "blocked" ? t.blocked : turn.role === "assistant" ? t.working : t.border)).child(div().text_size(10).text_color(t.dim).child(timeLabel(at))),
      div().w(30).flex_none().text_size(10).font_medium().text_color(isPerson ? t.foreground : t.muted).child(isPerson ? "Jij" : turn.role === "compaction" ? "Systeem" : "Agent"),
      v_flex().flex_1().min_w(0).gap(3).child(div().text_size(12).text_color(t.foreground).when(!open, el => el.truncate()).child(open ? turn.text || line : line)).when(turn.count > 1, el => el.child(div().text_size(10).text_color(t.dim).child(`+${turn.count - 1}`)))
    ]));
  }
  for (const shot of shots) rows.push(h_flex().items_center().gap(8).py(5).on_click(() => openShot(shot)).children([div().w(54).h(36).rounded(5).bg(t.raised).child(" "), v_flex().gap(2).child(div().text_size(10).text_color(t.dim).child(shot.date ?? "Shot")).child(div().text_size(12).text_color(t.foreground).child(shot.title)), div().flex_1(), div().text_size(10).text_color(t.muted).child(shot.note)]));
  return rows;
}
