// The inbox strip of the daily layout: agents in the shown profile that need the
// person (blocked first, then done), each with what it last said and an Open button.
import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, checking, hc, run, theme } from "herdr";
import { agentInProfile } from "./profile.js";
import { spinner, tint } from "./status.js";

const RANK = { blocked: 0, done: 1 };

// The last line that reads like a question or request, else the last non-empty line.
function lastWords(text) {
  const lines = text.split("\n").map((l) => l.replace(/[│╭╮╰╯─┃]/g, "").trim()).filter((l) => l.length > 2);
  const asked = [...lines].reverse().find((l) => /\?|allow|approve|permission|proceed|wants to|do you want/i.test(l));
  return (asked ?? lines.at(-1) ?? "").slice(0, 140);
}

export default class Inbox extends View {
  init(_props, cx) {
    this.said = {}; // address -> { since, text }
    this.live = !checking();
    this.cx = null;
  }

  // Read a blocked agent's screen once per state change, to show its question.
  readScreen(agent, cx) {
    const seen = this.said[agent.address];
    if (!this.live || (seen && seen.since === agent.since)) return;
    this.said[agent.address] = { since: agent.since, text: seen?.text ?? "" };
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["read", agent.address, "--lines", "25"]);
        if (r.code === 0) this.said[agent.address] = { since: agent.since, text: lastWords(r.stdout) };
      } catch { /* the terminal went away */ }
      cx.notify();
    });
  }

  open(agent) {
    run("agent.focus", { terminal: agent.address });
    run("pane.focus", { terminal: agent.address });
  }

  item(t, a, cx) {
    if (a.status === "blocked") this.readScreen(a, cx);
    const color = a.status === "blocked" ? t.blocked : t.done;
    const words = a.status === "blocked" ? (this.said[a.address]?.text || a.title) : (a.title || "finished");
    return h_flex().id(`inbox-${a.address}`).h(28).flex_none().max_w(560).min_w(0).pl(8).pr(4).gap(8).items_center()
      .rounded(8).bg(a.status === "blocked" ? tint(t.blocked, "14") : t.surface).border_1().border_color(a.status === "blocked" ? tint(t.blocked, "66") : t.border)
      .hover((s) => s.bg(t.hover)).cursor_pointer().on_click(() => this.open(a))
      .child(a.status === "blocked" ? div().size(6).flex_none().rounded_full().bg(color) : svg("mods/workspace-chrome/check.svg").size(13).flex_none().text_color(color))
      .child(div().flex_none().font_medium().text_color(t.foreground).child(a.program?.name ?? a.app ?? "Agent"))
      .child(div().flex_none().text_color(t.dim).child(`${a.space_name} › ${a.tab_name || a.tab_index}`))
      .child(div().min_w(0).truncate().text_color(t.muted).child(words))
      .child(div().flex_none().px(8).h(20).flex().items_center().rounded(6).text_size(11).font_medium()
        .bg(a.status === "blocked" ? t.blocked : t.hover).text_color(a.status === "blocked" ? t.background : t.foreground)
        .child("Open"));
  }

  render(cx) {
    const t = theme();
    const mine = agents().filter(agentInProfile);
    const waiting = mine.filter((a) => a.status in RANK)
      .sort((a, b) => RANK[a.status] - RANK[b.status] || (a.since ?? 0) - (b.since ?? 0));
    const working = mine.filter((a) => a.status === "working").length;
    for (const k of Object.keys(this.said)) if (!waiting.some((a) => a.address === k)) delete this.said[k];

    const blocked = waiting.some((a) => a.status === "blocked");
    return h_flex().size_full().px(12).gap(8).items_center().text_size(12).overflow_hidden()
      .bg(t.chrome).border_b_1().border_color(t.border)
      .child(div().flex_none().text_size(11).font_medium().text_color(blocked ? t.blocked : t.dim).child("Inbox"))
      .when(waiting.length === 0, (el) => el.child(div().text_color(t.dim).child("Nothing needs you")))
      .child(h_flex().flex_1().min_w(0).gap(6).items_center().overflow_hidden().children(waiting.map((a) => this.item(t, a, cx))))
      .child(h_flex().id("inbox-working").flex_none().h(24).px(8).gap(8).items_center().rounded(6)
        .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .tooltip("Show or hide the agents list")
        .on_click(() => run("layout.toggle", { id: "agents" }))
        .when(working > 0, (el) => el.child(spinner(t)))
        .child(`${working} working`));
  }
}
