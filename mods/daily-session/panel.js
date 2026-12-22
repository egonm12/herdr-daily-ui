// The Session panel body, top to bottom: header, status line, digest
// ("Sinds je weg was"), needs-you, orientation, earlier episodes, shots.
// Layout follows docs/prototypes/session-panel.html.
import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";
import { settings, exec } from "herdr";
import { timeLabel, durationLabel, firstLine, messageText } from "./transcript.js";
import { buildEpisodes, countLabel } from "./episodes.js";
import { linkKey, isLocalLink, canOpen, destination } from "./links.js";
import { quickLinks, searchLinks } from "./link-priority.js";

const DAY = 24 * 60 * 60 * 1000;
const at = value => Date.parse(value) || 0;
// Summary fields come from a model: never hand child() anything but text.
// Orientation lines stay short: about two lines at panel width.
const clip = (text, max = 110) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const str = value => (value == null ? "" : typeof value === "string" ? value : Array.isArray(value) ? value.join(", ") : String(value));
const icon = (t, name, size = 12) => svg(`mods/daily-session/${name}.svg`).size(size).flex_none().text_color(t.muted);
const mono = () => settings().font_family ?? "JetBrains Mono";
const weekday = ms => ["zo", "ma", "di", "wo", "do", "vr", "za"][new Date(ms).getDay()];
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const stamp = ms => (sameDay(ms, Date.now()) ? timeLabel(ms) : `${weekday(ms)} ${timeLabel(ms)}`);

const section = (t, children, last = false) =>
  v_flex().px(16).py(12).gap(8).when(!last, el => el.border_b_1().border_color(t.border)).children(children);

const sectionHead = (t, label, right) =>
  h_flex().h(28).items_center().justify_between().children([
    div().text_size(12).font_semibold().text_color(t.foreground).child(label),
    right ?? div(),
  ]);

function button(t, id, label, onClick, { solid = false, leading } = {}) {
  return h_flex().id(id).h(28).px(10).gap(6).items_center().rounded(6).cursor_pointer().text_size(12)
    .when(solid, el => el.bg(t.solid).text_color(t.solid_foreground))
    .when(!solid, el => el.border(1).border_color(t.input).text_color(t.foreground).hover(s => s.bg(t.hover)))
    .on_click((_e, cx) => { onClick(cx); cx.notify(); })
    .children([...(leading ? [leading] : []), div().child(label)]);
}

// One outcome: verb first, then the name (file names in mono), folder or
// detail muted after it, time on the right.
function outcomeRow(t, item, { detailBelow = false, scope = "row" } = {}) {
  const file = item.kind === "file";
  const name = div().flex_none().max_w(200).truncate().text_color(t.foreground)
    .when(file, el => el.font_family(mono())).child(str(item.name));
  const extra = file ? item.folder : item.detail;
  const line = h_flex().flex_1().min_w(0).gap(6).items_baseline().children([
    div().flex_none().text_color(t.muted).child(item.label),
    name,
    ...(extra && !detailBelow ? [div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(str(extra))] : []),
  ]);
  // Links open in the browser.
  return h_flex().min_h(28).gap(8).items_center().text_size(12)
    .when(!!item.url, el => el.id(`${scope}-${item.url}-${item.timestamp}`).cursor_pointer().rounded(4)
      .hover(s => s.bg(t.hover))
      .on_click((_e, cx) => { exec("open", [item.url]).catch(() => {}); cx.stop_propagation(); }))
    .children([
    v_flex().flex_1().min_w(0).children([
      line,
      ...(extra && detailBelow ? [div().text_size(11).text_color(t.muted).truncate().child(str(extra))] : []),
    ]),
    div().flex_none().text_size(11).text_color(t.muted).child(timeLabel(item.timestamp)),
  ]);
}

function header(t, s, prompts) {
  const started = s.turns[0]?.timestamp;
  const meta = [s.spaceName, started ? `gestart ${stamp(at(started))}` : "", `${prompts.length} ${prompts.length === 1 ? "prompt" : "prompts"}`]
    .filter(Boolean).join(" · ");
  return v_flex().px(16).pt(14).pb(10).gap(2).children([
    div().text_size(13).font_semibold().text_color(t.foreground).truncate().child(str(s.title())),
    div().text_size(11).text_color(t.muted).truncate().child(meta),
  ]);
}

// What the agent does right now, from its last tool call.
function liveLine(s) {
  const call = [...s.rows].reverse()
    .flatMap(entry => (Array.isArray(entry.message?.content) ? [...entry.message.content].reverse() : []))
    .find(block => block?.type === "toolCall");
  if (!call) return "denkt na";
  const path = call.arguments?.path;
  const short = path ? path.split("/").slice(-2).join("/") : "";
  if (call.name === "write") return `schrijft ${short}`;
  if (call.name === "edit") return `bewerkt ${short}`;
  if (call.name === "read") return `leest ${short}`;
  if (call.name === "bash") return `voert uit: ${firstLine(call.arguments?.command).slice(0, 40)}`;
  return call.name;
}

function statusLine(t, s, agent, spinner) {
  const lastAt = at(s.turns.at(-1)?.timestamp);
  if (agent?.status === "working") {
    return h_flex().px(16).pb(10).gap(6).items_center().text_size(12).children([
      spinner(t, 12),
      div().font_medium().child("Werkt nu:"),
      div().flex_1().min_w(0).truncate().text_color(t.muted).child(liveLine(s)),
    ]);
  }
  if (lastAt && Date.now() - lastAt > DAY) {
    const days = Math.floor((Date.now() - lastAt) / DAY);
    return h_flex().px(16).pb(10).gap(6).items_center().text_size(12).text_color(t.muted).children([
      div().w(6).h(6).rounded_full().bg(t.idle),
      div().child(`${days === 1 ? "1 dag" : `${days} dagen`} stil · laatst actief ${stamp(lastAt)}`),
    ]);
  }
  return null;
}

function digest(t, s, items, looked) {
  const shown = s.showAllDigest ? items : items.slice(-4);
  return v_flex().mx(16).mb(12).px(12).py(8).rounded(8).bg(t.canvas).children([
    h_flex().h(28).gap(6).items_center().text_size(12).children([
      icon(t, "eye"),
      div().font_semibold().child("Sinds je weg was"),
      div().text_color(t.muted).child(`· je keek om ${stamp(looked)}`),
    ]),
    ...shown.map(item => outcomeRow(t, item, { detailBelow: true, scope: "digest" })),
    ...(items.length > shown.length
      ? [h_flex().id("digest-more").h(28).gap(6).items_center().cursor_pointer().text_size(12)
        .on_click((_e, cx) => { s.showAllDigest = true; cx.notify(); })
        .children([icon(t, "chevron-down"), div().child(`+${items.length - shown.length} meer`)])]
      : []),
  ]);
}

function needsYou(t, s, agent, statusChip, run) {
  const reply = [...s.rows].reverse().find(entry => entry.message?.role === "assistant" && messageText(entry.message));
  const text = messageText(reply?.message);
  const question = text.split("\n").map(line => line.trim()).filter(Boolean).find(line => line.endsWith("?")) ?? firstLine(text);
  return section(t, [
    h_flex().gap(8).items_start().children([
      statusChip(t, "blocked"),
      v_flex().flex_1().min_w(0).gap(2).children([
        div().text_size(12).text_color(t.foreground).child(str(question)),
        div().text_size(11).text_color(t.muted).child(`gevraagd om ${timeLabel(reply?.timestamp)}`),
      ]),
    ]),
    ...(s.showProposal ? [div().text_size(12).text_color(t.foreground).child(text)] : []),
    h_flex().gap(8).children([
      button(t, "to-question", "Naar vraag", () => run("agent.focus", { terminal: agent.address }), { solid: true }),
      button(t, "show-proposal", s.showProposal ? "Verberg voorstel" : "Toon voorstel", () => { s.showProposal = !s.showProposal; }),
    ]),
  ]);
}

function orientation(t, s, prompts) {
  const row = (name, label, value) => h_flex().gap(8).items_start().py(4).text_size(12).children([
    div().pt(2).child(icon(t, name)),
    div().w(64).flex_none().text_color(t.muted).child(label),
    div().flex_1().min_w(0).text_color(value ? t.foreground : t.muted).child(clip(str(value)) || (s.summaryFor ? "Wordt samengevat…" : "Nog niet samengevat")),
  ]);
  if (prompts.length < 3) {
    return section(t, [
      row("target", "Vraag", firstLine(prompts[0]?.text) || "Nog geen prompt"),
      div().text_size(12).text_color(t.muted).child("Doel, stand en volgende stap verschijnen na 3 prompts."),
      ...(s.error ? [div().text_size(11).text_color(t.muted).child(str(s.error))] : []),
    ]);
  }
  const sum = s.summary ?? {};
  return section(t, [
    row("target", "Doel", sum.goal),
    row("flag", "Stand", sum.now),
    row("arrow-right", "Volgende", sum.next),
    ...(s.error ? [div().text_size(11).text_color(t.muted).child(s.error)] : []),
  ]);
}


// ---- Links: documents and references of this session ----
const LINKS_SHOWN = 2;
const KIND_LABEL = { file: "bestand", reference: "link", workspace: "document" };
const DEST_LABEL = { browser: "Opent in browser", editor: "Opent in editor naast de agent", standaardapp: "Opent in standaardapp" };
const linkIcon = l => (l.edited ? "pencil" : l.kind === "file" ? "doc" : l.url ? "external" : "link");

function linkRow(t, s, l, n) {
  const key = linkKey(l);
  const gone = !!s.linkGone[key];
  const openable = canOpen(l) && !gone;
  const local = isLocalLink(l);
  const sub = local ? l.path.replace(/\/[^/]*$/, "") || "." : l.detail;
  const dest = openable ? DEST_LABEL[destination(l)] : gone ? "Bestand is verwijderd" : "";
  return h_flex().id(`link-${key}`).gap(8).items_start().px(4).py(2).rounded(6)
    .opacity(s.sessionMotion?.entering.has(`row:${key}`) ? 0.8 : 1)
    .transition("opacity", { duration: 180, easing: "ease-out" })
    .when(openable, el => el.cursor_pointer().hover(st => st.bg(t.hover)))
    .on_click((e, cx) => { if (openable) s.openLinkRow(l, cx, !!e.modifiers?.platform && local); cx.stop_propagation(); })
    .children([
      div().pt(2).child(svg(`mods/daily-session/${linkIcon(l)}.svg`).size(14).flex_none().text_color(l.edited && !gone ? t.foreground : t.muted)),
      v_flex().flex_1().min_w(0).children([
        h_flex().gap(6).items_baseline().children([
          div().flex_1().min_w(0).truncate().text_size(12).text_color(gone || !openable ? t.muted : t.foreground)
            .when(l.edited, el => el.font_medium()).when(local, el => el.font_family(mono())).child(str(l.name)),
          div().flex_none().text_size(11).text_color(t.muted).child(gone ? "verwijderd" : n ? String(n) : stamp(at(l.timestamp))),
        ]),
        div().truncate().text_size(11).text_color(t.muted).when(local, el => el.font_family(mono()))
          .child([str(sub), openable && dest ? dest : ""].filter(Boolean).join(" · ")),
      ]),
    ]);
}

function linksSection(t, s) {
  const all = quickLinks(s.links ?? []);
  if (!all.length) return null;
  const edited = all.filter(l => l.edited).length;
  const shown = all.slice(0, LINKS_SHOWN);
  const rows = shown.map((l, i) => linkRow(t, s, l,
    i < LINKS_SHOWN && canOpen(l) && !s.linkGone[linkKey(l)] ? i + 1 : 0));
  return section(t, [
    sectionHead(t, "Links", div().text_size(11).text_color(t.muted).child(edited ? `${edited} bewerkt · ${all.length}` : String(all.length))),
    v_flex().id("links-list").gap(2).track_focus(s.linksFocus)
      .on_key_down((e, cx) => {
        const i = Number(e.keystroke) - 1;
        const l = shown[i];
        if (l && canOpen(l) && !s.linkGone[linkKey(l)]) { s.openLinkRow(l, cx); cx.stop_propagation(); }
      }).children(rows),
    button(t, "links-all", "Alle links bekijken", () => {
      s.linkSearch.set_value("");
      s.showAllLinks = true;
    }, { leading: icon(t, "chevron-right") }),
  ]);
}

export function fullLinksPanel(t, s) {
  const all = quickLinks(s.links ?? []);
  const matches = searchLinks(all, s.linkSearch.value());
  const backLabel = "Terug naar sessie";
  return v_flex().size_full().min_h(0).children([
    h_flex().h(44).flex_none().px(8).gap(8).items_center().border_b_1().border_color(t.border).bg(t.surface)
      .child(div().id("links-back").size(26).flex_none().flex().items_center().justify_center().rounded(6)
        .cursor_pointer().tooltip(backLabel).accessibility_label(backLabel).hover(style => style.bg(t.hover))
        .on_click((_e, cx) => { s.linkSearch.blur(); s.showAllLinks = false; cx.notify(); })
        .child(icon(t, "chevron-left", 14)))
      .child(div().flex_1().text_size(13).font_semibold().child("Links"))
      .child(div().pr(4).text_size(11).text_color(t.muted).child(matches.length === all.length ? String(all.length) : `${matches.length} van ${all.length}`)),
    h_flex().flex_none().h(32).mx(12).my(8).items_center().px(8).rounded(8).border_1()
      .border_color(s.linkSearchFocused ? t.accent : t.input).bg(t.background)
      .child(Input.new(s.linkSearch).flex_1().text_size(12).text_color(t.foreground)),
    v_flex().id("full-links-results").flex_1().min_h(0).overflow_y_scrollbar().px(12).gap(2).children(matches.length
      ? matches.map(link => linkRow(t, s, link, 0))
      : [div().py(8).text_size(12).text_color(t.muted).child(all.length ? "Geen links gevonden." : "Geen links in deze sessie.")]),
  ]);
}

// Episode: show the links used here, including source files left out of Quick Links.
function linksInEpisode(links, ep) {
  return links.flatMap(link => {
    const events = (link.events ?? [link]).filter(event => at(event.timestamp) >= ep.start && at(event.timestamp) < (ep.until ?? Infinity));
    if (!events.length) return [];
    return [{ ...link, edited: events.some(event => event.edited), timestamp: events.reduce((latest, event) => at(event.timestamp) > at(latest) ? event.timestamp : latest, events[0].timestamp) }];
  }).sort((a, b) => at(b.timestamp) - at(a.timestamp));
}

function episodeLinks(t, s, ep, own) {
  if (!own.length) return null;
  return v_flex().id(`eplinks-${ep.id}`).text_size(11).text_color(t.muted).py(2).children(own.map((link, index) => {
    const openable = canOpen(link) && !s.linkGone[linkKey(link)];
    return h_flex().gap(4).min_w(0)
      .when(openable, row => row.id(`eplink-${ep.id}-${index}`).cursor_pointer().hover(style => style.bg(t.hover))
        .on_click((e, cx) => { s.openLinkRow(link, cx, !!e.modifiers?.platform && isLocalLink(link)); cx.stop_propagation(); }))
      .children([icon(t, link.edited ? "pencil" : "link"), div().truncate().child(str(link.name))]);
  }));
}

function episodeView(t, s, ep) {
  const open = s.openEpisodes[ep.id];
  const span = `${stamp(ep.start)}–${sameDay(ep.start, ep.end) ? timeLabel(ep.end) : stamp(ep.end)}`;
  const links = linksInEpisode(s.links ?? [], ep);
  const remaining = ep.outcomes.filter(item => !links.some(link => item.url ? item.url === link.url : item.kind === "file" && link.kind === "file" && item.name === link.name));
  const edited = links.filter(link => link.edited).length;
  const linked = links.length - edited;
  const counts = [edited ? `${edited} bewerkt` : null, linked ? `${linked} gelinkt` : null, countLabel(remaining)].filter(Boolean).join(" · ");
  const head = h_flex().id(`ep-${ep.id}`).gap(8).items_start().px(8).py(6).rounded(6).cursor_pointer()
    .when(open, el => el.bg(t.hover)).hover(st => st.bg(t.hover))
    .on_click((_e, cx) => {
      s.openEpisodes[ep.id] = !open;
      if (!open) s.reveal(cx, [`episode:${ep.id}`]);
      cx.notify();
    })
    .children([
      div().pt(2).child(icon(t, open ? "chevron-down" : "chevron-right")),
      v_flex().flex_1().min_w(0).children([
        div().text_size(12).text_color(t.foreground).truncate().child(str(ep.title)),
        div().text_size(11).text_color(t.muted).truncate().child([span, counts].filter(Boolean).join(" · ")),
      ]),
    ]);
  if (!open) return [head];
  const showPrompts = s.openPrompts[ep.id];
  const body = v_flex().id(`episode-body-${ep.id}`).ml(14).pl(12).border_l_1().border_color(t.border)
    .opacity(s.sessionMotion?.entering.has(`episode:${ep.id}`) ? 0.8 : 1)
    .transition("opacity", { duration: 160, easing: "ease-out" }).children([
    ...[episodeLinks(t, s, ep, links)].filter(Boolean),
    ...remaining.map(item => outcomeRow(t, item, { scope: `ep-${ep.id}` })),
    h_flex().id(`prompts-${ep.id}`).h(28).gap(6).items_center().cursor_pointer().text_size(12).text_color(t.muted)
      .on_click((_e, cx) => { s.openPrompts[ep.id] = !showPrompts; cx.notify(); })
      .children([icon(t, showPrompts ? "chevron-down" : "chevron-right"),
        div().child(showPrompts ? "Verberg prompts" : `${ep.prompts.length} ${ep.prompts.length === 1 ? "prompt" : "prompts"} tonen`)]),
    ...(showPrompts ? ep.prompts.map(p => h_flex().gap(8).py(3).text_size(12).children([
      div().flex_1().min_w(0).text_color(t.foreground).child(firstLine(p.text)),
      div().flex_none().text_size(11).text_color(t.muted).child(timeLabel(p.timestamp)),
    ])) : []),
  ]);
  return [head, body];
}

function pauseDivider(t, ms, key) {
  return h_flex().id(key).h(28).px(8).gap(8).items_center().children([
    div().flex_none().text_size(11).text_color(t.muted).child(`Pauze ${durationLabel(ms)}`),
    div().flex_1().h(1).bg(t.border),
  ]);
}

function earlier(t, s, episodes, promptCount) {
  if (!episodes.length) return null;
  const rows = [];
  // Newest episode first.
  [...episodes].reverse().forEach((ep, i, list) => {
    rows.push(...episodeView(t, s, ep));
    if (ep.pauseBefore && i < list.length - 1) rows.push(pauseDivider(t, ep.pauseBefore, `pause-${ep.id}`));
  });
  return section(t, [
    sectionHead(t, "Eerder", div().text_size(11).text_color(t.muted).child(`${promptCount} prompts`)),
    v_flex().gap(2).children(rows),
  ]);
}

function shotsSection(t, s) {
  const shots = s.sessionShots();
  if (!shots.length) return null;
  const pair = shots.slice(0, 2);
  const tile = shot => v_flex().id(`shot-${shot.image}`).flex_1().min_w(0).gap(4).cursor_pointer()
    .on_click((_e, cx) => { s.openShot(shot, cx); cx.stop_propagation(); })
    .children([
      div().h(96).rounded(6).overflow_hidden().border(1).border_color(t.border).bg(t.canvas)
        .child(image(shot.thumb ?? shot.image).w_full().h_full()),
      div().text_size(12).text_color(t.foreground).truncate().child(str(shot.title)),
      div().text_size(11).text_color(t.muted).child(timeLabel(shot.time)),
    ]);
  return section(t, [
    sectionHead(t, "Screenshots", shots.length >= 2
      ? button(t, "compare", "Vergelijk", cx => s.openCompare(pair, cx), { leading: icon(t, "compare") })
      : null),
    h_flex().gap(8).children(pair.map(tile)),
  ], true);
}

export function sessionPanel({ state: s, t, agent, outcomes, run, statusChip, spinner }) {
  const prompts = s.turns.filter(turn => turn.role === "user");
  const looked = s.lookedAt();
  const fresh = looked ? outcomes.filter(item => at(item.timestamp) > looked) : [];
  const episodes = buildEpisodes(s.turns, outcomes, s.summary?.episodes ?? []);
  const parts = [
    header(t, s, prompts),
    statusLine(t, s, agent, spinner),
    fresh.length ? digest(t, s, fresh, looked) : null,
    agent?.status === "blocked" ? needsYou(t, s, agent, statusChip, run) : null,
    orientation(t, s, prompts),
    linksSection(t, s),
    earlier(t, s, episodes, prompts.length),
    shotsSection(t, s),
    !outcomes.length && !(s.links ?? []).length
      ? v_flex().px(16).py(24).gap(6).items_center().children([
        icon(t, "inbox", 20),
        div().text_size(12).font_medium().text_color(t.foreground).child("Nog geen resultaten"),
        div().text_size(12).text_color(t.muted).text_center()
          .child("Bestanden, commits en klembord verschijnen hier zodra de agent iets schrijft of verstuurt."),
      ])
      : null,
  ].filter(Boolean);
  return v_flex().id("session-scroll").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(s.scroll).children(parts);
}
