import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { dayLabel, durationLabel, firstLine, timeLabel } from "./transcript.js";

const PAUSE = 10 * 60 * 1000;
const GUTTER = 40;
const RAIL = 14;

// Shot file names start with YYYY-MM-DD-HHMM, local time.
export const shotTime = shot => {
  const m = shot.image.split("/").at(-1).match(/^(\d{4})-(\d\d)-(\d\d)-(\d\d)(\d\d)/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : 0;
};

// One timeline row: a gutter (time marks, pause lengths), the rail (a line
// segment in `tone` and an optional dot) and the content.
function railRow({ id, t, gutter, tone, dot, content, onClick, pause }) {
  const line = color => div().w(pause ? 0 : 1).flex_1().bg(color ?? t.border);
  const rail = v_flex().w(RAIL).flex_none().items_center()
    .child(line(tone))
    .when(dot, el => el.child(div().w(7).h(7).rounded_full().border(1).border_color(dot.ring ?? t.input).bg(dot.fill ?? t.background)))
    .when(pause, el => el.child(svg("mods/daily-session/zigzag-v.svg").w(8).h(22).flex_none().text_color(t.dim)))
    .child(line(tone));
  return h_flex().id(id).items_stretch().gap(8)
    .when(onClick, el => el.cursor_pointer().on_click(onClick))
    .children([
      div().w(GUTTER).flex_none().flex().items_center().justify_end().text_size(10).text_color(t.dim).child(gutter ?? ""),
      rail,
      div().flex_1().min_w(0).py(5).child(content),
    ]);
}

export function timelineRows({ turns, shots, expanded, setExpanded, openShot, t, agentStatus }) {
  const now = Date.now();
  // Newest first; shots sit between turns at their own time.
  const items = [
    ...turns.map(turn => ({ kind: "turn", at: Date.parse(turn.timestamp) || 0, turn })),
    ...shots.map(shot => ({ kind: "shot", at: shotTime(shot), shot })),
  ].sort((a, b) => b.at - a.at);

  const newest = items.find(item => item.kind === "turn")?.turn;
  const working = agentStatus === "working";
  const asking = agentStatus === "blocked";

  const rows = [railRow({
    id: "session-now", t, gutter: "", tone: working && newest?.role === "user" ? t.working : null,
    dot: { fill: t.accent, ring: t.accent },
    content: h_flex().gap(6).items_baseline().text_size(12)
      .child(div().text_color(t.foreground).font_medium().child("Nu"))
      .child(div().text_size(10).text_color(t.dim).child(timeLabel(now))),
  })];

  let previous = now, lastDay = dayLabel(now), inWork = working && newest?.role === "user";
  for (const item of items) {
    const { at } = item;
    if (previous - at >= PAUSE) {
      rows.push(railRow({ id: `pause-${at}`, t, pause: true, gutter: `(${durationLabel(previous - at)})`, content: div().h(22) }));
    }
    const day = dayLabel(at);
    if (day !== lastDay) {
      rows.push(railRow({ id: `day-${at}`, t, tone: inWork ? t.working : null, content: div().pt(6).text_size(10).font_medium().text_color(t.dim).child(day) }));
      lastDay = day;
    }
    previous = at;

    if (item.kind === "shot") {
      const { shot } = item;
      rows.push(railRow({
        id: `shot-${shot.image}`, t, tone: inWork ? t.working : null,
        onClick: (_e, cx) => { openShot(shot); cx.stop_propagation(); },
        content: h_flex().gap(10).items_start().children([
          div().w(96).h(60).flex_none().rounded(4).overflow_hidden().bg(t.raised).border(1).border_color(t.border)
            .child(image(shot.thumb ?? shot.image).w_full().h_full()),
          v_flex().flex_1().min_w(0).gap(2).children([
            div().text_size(10).text_color(t.dim).child(timeLabel(at)),
            div().text_size(12).text_color(t.foreground).truncate().child(shot.title),
            div().text_size(11).text_color(t.muted).child(shot.note || ""),
          ]),
        ]),
      }));
      continue;
    }

    const { turn } = item;
    const open = expanded === turn.id;
    const person = turn.role === "user";
    const isNewestReply = turn === newest && turn.role === "assistant";
    const asked = isNewestReply && asking;
    // The segment of an agent reply covers the work it did since the prompt.
    const tone = asked ? t.blocked : turn.role === "assistant" && turn.work ? t.working : null;
    inWork = false;
    const who = person ? "Jij" : turn.role === "compaction" ? "Pi" : asked ? "Agent vroeg" : "Agent";
    const text = turn.role === "compaction" ? "Gesprek samengevat" : turn.text || (turn.work ? "Werk uitgevoerd" : "");
    rows.push(railRow({
      id: `turn-${turn.id}`, t, tone,
      dot: { fill: person ? t.foreground : t.background, ring: asked ? t.blocked : person ? t.foreground : t.input },
      onClick: (_e, cx) => { setExpanded(open ? null : turn.id); cx.notify(); },
      content: v_flex().gap(4).children([
        h_flex().gap(6).items_baseline().min_w(0).children([
          div().flex_none().text_size(12).font_medium().text_color(asked ? t.blocked : person ? t.foreground : t.muted).child(who),
          div().flex_none().text_size(10).text_color(t.dim).child(timeLabel(at)),
          div().flex_1().min_w(0).text_size(12).text_color(person ? t.foreground : t.muted).truncate().child(firstLine(text)),
          ...(turn.count > 1 ? [div().flex_none().px(5).rounded(4).bg(t.raised).text_size(10).text_color(t.muted).child(`+${turn.count - 1}`)] : []),
        ]),
        ...(open ? [div().text_size(12).text_color(t.foreground).child(text)] : []),
      ]),
    }));
  }
  return rows;
}
