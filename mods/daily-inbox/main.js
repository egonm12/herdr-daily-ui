import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, Textarea, TextareaState } from "gpui-base";
import { appHome, home, closeOverlay, exec, focused, notify, openOverlay, panes, props, readTextFile, run, setShared, shared, spaces, theme, watchFolder, window } from "herdr";
import { elapsed, spinner, statusChip, tint } from "./status.js";

const DEFAULTS = { get vault() { return `${home()}/stack/Vault`; }, inbox: "00-Inbox" };
const icon = name => `mods/daily-inbox/${name}.svg`;
const time = iso => { const d = new Date(iso); return Number.isNaN(+d) ? "" : d.toTimeString().slice(0, 5); };
const titleCase = value => value ? value[0].toUpperCase() + value.slice(1) : "";
function parse(path, text) {
  const front = text.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/);
  if (!front || !/^type:\s*inbox-item\s*$/m.test(front[1])) return null;
  const meta = {};
  for (const line of front[1].split(/\r?\n/)) { const m = line.match(/^([\w_-]+):\s*(.*)$/); if (m) meta[m[1]] = m[2].replace(/^['"]|['"]$/g, ""); }
  const body = text.slice(front[0].length), idx = body.indexOf("## Timeline"), person = (idx < 0 ? body : body.slice(0, idx)).trim();
  const lines = idx < 0 ? [] : body.slice(idx + 11).split(/\r?\n/).map(line => {
    const m = line.match(/^\s*-\s*(\d{1,2}:\d{2})\s*·\s*([^·]+?)\s*·\s*(.*)$/); if (!m) return null;
    const chunks = m[3].split(/\s*·\s*/), tail = chunks.slice(1).join(" · ");
    const url = tail.match(/https?:\/\/\S+/)?.[0];
    return { at: m[1], verb: m[2].trim().toLowerCase(), text: chunks[0].trim(), link: url || tail || null };
  }).filter(Boolean);
  return { path, base: path.split(/[\\/]/).pop(), ...meta, area: (meta.area || "").replace(/^\[\[|\]\]$/g, ""), person, lines };
}
function age(since) {
  if (since == null) return "";
  const ms = since < 1e12 ? since * 1000 : since, minutes = Math.max(1, Math.floor((Date.now() - ms) / 60000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60); return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}


const VERBS = { captured: "Captured", classified: "Classified as", working: "", drafted: "Drafted:", did: "", done: "Done:", waiting: "Waiting:", asked: "Asked you:", failed: "Failed:", instruction: "You:", paused: "Paused", stopped: "Stopped", resumed: "Resumed:", sent: "Sent:", filed: "Filed to" };
function stepText(l) {
  const v = VERBS[l.verb];
  if (v === undefined || v === "") return l.text;
  return `${v} ${l.text}`;
}
const LEVELS = { do: "Do it, nobody else involved", draft: "Draft it, you send", ask: "Ask you first", keep: "Nothing, keep the idea" };
function shortPath(p) { const m = String(p || "").match(/(00-Inbox\/.*)$/); return m ? m[1] : p; }
function linkLabel(link) {
  if (/mail\.google\.com.*compose=/.test(link)) return "Draft in Gmail";
  if (/mail\.google\.com/.test(link)) return "Gmail drafts";
  if (/calendar\.google\.com/.test(link)) return "Google Calendar";
  if (/^https?:/.test(link)) return link.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return link;
}
function resultLink(i) {
  const steps = [...i.lines].reverse();
  return steps.find(step => step.verb === "drafted" && step.link)?.link
    || steps.find(step => step.verb === "did" && step.link)?.link;
}
function openLabel(i) {
  const l = resultLink(i) || "";
  if (/mail\.google\.com/.test(l)) return "Open draft in Gmail";
  if (/calendar\.google\.com/.test(l)) return "Open in Calendar";
  if (l && !/^https?:/.test(l)) return "Open in Obsidian";
  return l ? "Open result" : "Open item in Obsidian";
}

export default class Inbox extends View {
  init(_p, cx) {
    this.items = []; this.selected = null; this.filter = "all"; this.folds = { done: true }; this.folder = null; this.watch = null; this.otherCount = 0;
    this.timelineScroll = ScrollHandle.new();
    this.timelinePath = null;
    this.text = TextareaState.new({ placeholder: "Tell the agent what to do next with this…", rows: 2 });
    this.listText = TextareaState.new({ placeholder: "New item, or an instruction about your inbox…", rows: 2 });
    this.capture = TextareaState.new({ placeholder: "Whatever is on your mind. An agent sorts it out.", rows: 2 });
    this.capture.set_auto_grow(2, 7); this.text.set_auto_grow(1, 5); this.listText.set_auto_grow(1, 5);
    this.text.on("submit", (_e, c) => this.submit(c)); this.listText.on("submit", (_e, c) => this.submitList(c)); this.capture.on("submit", (_e, c) => this.captureItem(c));
    this.refresh(cx);
    cx.timer.every(10000, c => { if (window()?.visible) this.refresh(c); });
    cx.spawn(async c => { for (;;) { const dir = this.folder; if (!dir) { await c.sleep(1000); continue; } const w = watchFolder(dir); this.watch = w; try { await w; } catch {} if (this.watch === w) { this.watch = null; this.refresh(c); } } });
    cx.spawn(async c => { for (;;) { const cmd = await (await import("herdr")).nextCommand(); if (cmd === "focus-input") this.text.focus(); c.notify(); } });
  }
  close() { this.watch?.cancel(); }
  async refresh(cx) {
    try {
      const cfg = JSON.parse(await readTextFile(appHome() + "/mods/daily-inbox/local.json") || "{}"), vault = cfg.vault || DEFAULTS.vault, inbox = cfg.inbox || DEFAULTS.inbox;
      const dir = inbox.startsWith("/") ? inbox : vault + "/" + inbox; this.folder = dir; this.vault = vault;
      const r = await exec(appHome() + "/mods/daily-inbox/bin/inbox", ["ls", "--json"]), listing = JSON.parse(r.stdout);
      this.items = await Promise.all(listing.items.map(async item => {
        const source = await readTextFile(item.file).catch(() => null), parsed = source ? parse(item.file, source) : null;
        return { ...item, ...(parsed || {}), path: item.file, base: item.file.split("/").at(-1), area: parsed?.area || (item.area || "").replace(/^\[\[|\]\]$/g, ""), lines: parsed?.lines || [], person: parsed?.person || "" };
      }));
      this.items.sort((a, b) => (b.created || "").localeCompare(a.created || ""));
      this.otherCount = listing.others;
      const needs = this.items.filter(i => ["ask", "failed", "paused", "stopped"].includes(i.status)).length, working = this.items.filter(i => ["working", "classifying"].includes(i.status)).length, prior = shared("inbox.summary");
      if (prior?.needs !== needs || prior?.working !== working) setShared("inbox.summary", { needs, working }); cx.notify();
    } catch (error) { this.error = String(error); console.log("daily-inbox refresh failed", this.error); cx.notify(); }
  }
  submit(cx) {
    const item = this.items.find(i => i.path === this.selected), draft = this.text.value();
    if (!item || !draft.trim()) return;
    this.control(["do", item.path, "--", draft.trim()], cx, () => {
      if (this.text.value() === draft) this.text.set_value("");
    });
  }
  submitList(cx) { const value = this.listText.value().trim(); if (!value) return; this.listText.set_value(""); this.send(value, cx); }
  captureItem(cx) { const value = this.capture.value().trim(); if (!value) return; this.capture.set_value(""); const f = focused(), s = spaces().find(x => x.id === f?.space), cwd = panes().find(x => x.pane === f?.pane)?.cwd || f?.cwd || s?.folder || ""; cx.spawn(async (cx) => { try { await exec(appHome() + "/mods/daily-inbox/bin/inbox", ["add", "--space", s?.name || "", "--folder", cwd, "--source", "herdr", "--", value]); } catch {} this.refresh(cx); closeOverlay(props().overlay); }); }
  send(value, cx) { const item = this.items.find(i => i.path === this.selected); cx.spawn(async (cx) => { try { const args = item ? ["do", item.path, "--", value] : ["add", "--space", spaces().find(s => s.active)?.name || "", "--folder", focused()?.cwd || "", "--source", "herdr", "--", value]; await exec(appHome() + "/mods/daily-inbox/bin/inbox", args); } catch {} this.refresh(cx); }); }
  control(args, cx, onSuccess) {
    if (this.pendingControl) return;
    this.pendingControl = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await exec(appHome() + "/mods/daily-inbox/bin/inbox", args);
        if (r.code !== 0) throw new Error(r.stderr.trim() || "Inbox command failed");
        onSuccess?.();
      } catch (error) {
        notify({ title: "Inbox action failed", body: error.message || String(error), level: "error" });
      } finally {
        this.pendingControl = false;
        await this.refresh(cx);
      }
    });
  }
  action(name, i, cx) {
    if (name === "watch") { if (i.agent) run("terminal.peek", { terminal: i.agent }); return; }
    if (name === "open") { this.open(resultLink(i) || i.path); return; }
    if (name === "task") { this.control(["do", i.path, "--", "Make this a task"], cx); return; }
    this.control([name, i.path], cx, () => {
      if (name === "delete") {
        if (this.selected === i.path) this.selected = null;
        this.confirmDelete = null;
      }
    });
  }
  open(path) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(path)) { exec("open", [path]).catch(() => {}); return; }
    // Timeline links are vault-relative (02-Areas/…); Obsidian's path= needs an absolute path.
    let abs = path.replace(/^~(?=\/)/, home());
    if (!abs.startsWith("/")) abs = (this.vault || DEFAULTS.vault) + "/" + abs.replace(/^\.?\//, "");
    if (!/\.[a-z0-9]+$/i.test(abs)) abs += ".md";
    exec("open", [`obsidian://open?path=${encodeURIComponent(abs)}`]).catch(() => {});
  }
  iconBtn(t, glyph, label, fn) { return div().size(26).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer().tooltip(label).accessibility_label(label).hover(e => e.bg(t.hover)).on_click(fn).child(svg(icon(glyph)).size(14).text_color(t.muted)); }
  chip(t, i) {
    const status = i.status;
    if (status === "ask") return statusChip(t, "blocked");
    if (status === "failed") return statusChip(t, "blocked", { compact: true }).child("Failed");
    if (["working", "classifying"].includes(status)) return h_flex().flex_none().items_center().gap(4).h(20).text_size(11).font_medium().text_color(t.working).child(spinner(t)).child(age(Date.parse(i.created)) || elapsed(Date.parse(i.created)) || "Working");
    if (status === "done") return statusChip(t, "done");
    if (["paused", "stopped"].includes(status)) return div().flex_none().text_size(11).font_medium().text_color(t.muted).child(titleCase(status));
    if (status === "draft") return h_flex().flex_none().items_center().h(20).px(7).rounded_full().text_size(11).font_medium().bg(tint(t.done, "1f")).text_color(t.done).child("Draft ready");
    if (status === "unclassified" || status === "captured") return h_flex().flex_none().items_center().gap(4).h(20).text_size(11).text_color(t.idle).child(statusChip(t, "idle")).child("Saved");
    return div().flex_none();
  }
  resultKind(i, last) {
    if (["ask"].includes(i.status)) return "question"; if (i.status === "failed") return "warning";
    const text = `${last?.verb || ""} ${last?.text || ""} ${last?.link || ""} ${i.outcome || ""}`.toLowerCase();
    if (/gmail|mail|draft/.test(text)) return "mail"; if (/calendar|agenda|invite|afspraak/.test(text)) return "calendar";
    if (/terminal|agent/.test(text)) return "terminal"; return i.outcome || last ? "document" : null;
  }
  render(cx) {
    if (props()?.view === "capture") return this.renderCapture();
    const t = theme(), items = this.items, active = items.find(i => i.path === this.selected);
    const working = items.filter(i => i.path !== active?.path && ["working", "classifying"].includes(i.status));
    const button = (label, fn, primary = false) => h_flex().h(32).px(primary ? 14 : 12).items_center().rounded(8).cursor_pointer().text_size(12).font_medium().when(primary, e => e.bg(t.solid).text_color(t.solid_foreground)).when(!primary, e => e.border_1().border_color(t.input).bg(t.surface).text_color(t.foreground)).on_click(fn).child(label);
    const filters = h_flex().h(24).p(2).gap(2).rounded(6).bg(t.hover).children(["all", "tasks", "ideas"].map(f => div().px(7).h(20).flex().items_center().rounded(4).cursor_pointer().text_size(11).font_medium().text_color(this.filter === f ? t.foreground : t.muted).when(this.filter === f, e => e.bg(t.surface).border_1().border_color(t.border)).on_click((_e, cx) => { this.filter = f; cx.notify(); }).child(titleCase(f))));
    const header = h_flex().h(44).flex_none().px(8).gap(8).items_center().border_b_1().border_color(t.border).bg(t.surface).child(div().text_size(13).font_semibold().text_color(t.foreground).child("Inbox")).child(div().text_size(11).text_color(t.dim).child(`${items.length} items`)).child(div().flex_1()).child(filters).child(this.iconBtn(t, "plus", "Capture", (_e, cx) => openOverlay({ mod: "daily-inbox", kind: "dialog", frame: "none", width: 520, props: { view: "capture" } }))).child(this.iconBtn(t, "obsidian", "Open inbox in Obsidian", (_e, cx) => this.open(this.folder || DEFAULTS.vault + "/" + DEFAULTS.inbox)));
    const grouped = [["needs", "Needs you", items.filter(i => ["draft", "ask", "failed", "paused", "stopped"].includes(i.status))], ["progress", "In progress", items.filter(i => ["working", "classifying", "unclassified", "captured"].includes(i.status))], ["done", "Done", items.filter(i => i.status === "done")], ["ideas", "Ideas", items.filter(i => i.status === "kept")]];
    const visible = i => this.filter === "all" || (this.filter === "ideas" ? i.kind === "idea" : i.kind !== "idea");
    const card = i => {
      const run = ["working", "classifying"].includes(i.status), last = i.lines.at(-1), summary = run ? (last?.text || i.outcome || "Sorting it out") : i.outcome, result = this.resultKind(i, last);
      const meta = h_flex().h(20).flex_none().gap(6).items_center().text_size(11).text_color(t.dim).child(div().truncate().text_color(t.muted).font_medium().when(i.confidence === "low", e => e.underline().tooltip("A guess: check it")).child(i.area || "Not sorted yet")).when(Boolean(i.area), e => e.child("·")).child(titleCase(i.kind || "")).child("·").child(time(i.created)).child(div().flex_1()).child(this.chip(t, i));
      return v_flex().id("item-" + i.base).relative().mx(5).px(10).py(8).gap(0).rounded(8).border_1().border_color(t.border).bg(t.surface).cursor_pointer().when(["ask", "failed"].includes(i.status), e => e.bg(tint(t.blocked, "14")).border_color(tint(t.blocked, "66"))).hover(e => e.bg(t.popover)).on_click((_e, cx) => { this.selected = i.path; cx.notify(); }).child(meta).child(div().mt(2).text_size(12).font_medium().text_color(t.foreground).child(i.title || i.person)).when(Boolean(summary), e => e.child(h_flex().mt(3).gap(5).items_center().text_size(11).text_color(run ? t.working : t.muted).child(svg(icon(run ? "spin" : result || "document")).size(12).text_color(run ? t.working : t.dim).when(run, el => el.spin(1000))).child(div().flex_1().min_w(0).truncate().child(summary))));
    };
    const rows = [];
    if (working.length) rows.push(v_flex().gap(2).px(8).py(6).border_b_1().border_color(t.border).bg(tint(t.working, "0f")).children(working.map(i => h_flex().h(26).gap(6).items_center().cursor_pointer().on_click((_e, cx) => { this.selected = i.path; cx.notify(); }).child(spinner(t)).child(div().min_w(0).flex_none().max_w(130).truncate().text_size(11).font_medium().text_color(t.foreground).child(i.title || i.person)).child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(i.lines.at(-1)?.text || "Working")).child(div().flex_none().text_size(11).font_medium().text_color(t.working).child(age(Date.parse(i.created)))))));
    if (active) rows.push(this.detail(t, active, cx, button));
    else {
      this.timelinePath = null;
      rows.push(v_flex().flex_1().min_h(0).overflow_y_scrollbar().px(8).py(6).children(grouped.flatMap(([key, label, list], index) => {
        const subset = list.filter(visible); if (!subset.length) return [];
        const folded = this.folds[key] ?? key === "done";
        return [h_flex().id("section-" + key).h(28).mt(index ? 8 : 0).px(4).gap(6).items_center().cursor_pointer().text_size(11).font_medium().text_color(t.dim).on_click((_e, cx) => { this.folds[key] = !folded; cx.notify(); }).child(svg(icon(folded ? "chevron-right" : "chevron-down")).size(10)).child(label).child(String(subset.length)), ...(folded ? [] : [v_flex().gap(4).children(subset.map(card))])];
      })).child(div().text_size(11).text_color(t.dim).px(4).pt(10).child(`Also in ${this.folder?.split("/").at(-1) || "00-Inbox"}: ${this.otherCount} other files`)));
    }
    return div().size_full().child(v_flex().size_full().bg(t.canvas).child(header).children(rows).child(this.composer(t, cx, Boolean(active))));
  }
  detail(t, i, cx, button) {
    const lines = i.lines.map((l, n) => {
      const type = l.verb === "captured" ? "plain" : ["working", "classifying"].includes(i.status) && n === i.lines.length - 1 ? "run" : ["waiting", "asked", "failed"].includes(l.verb) ? "need" : l.verb === "instruction" ? "me" : "ok";
      const glyph = type === "plain" ? "dot" : type === "run" ? "spin" : type === "need" ? (l.verb === "failed" ? "warning" : "question") : type === "me" ? "up" : "check";
      const color = type === "need" ? t.blocked : type === "run" ? t.working : type === "me" ? t.accent : type === "plain" ? t.idle : t.done;
      const result = l.link ? h_flex().id(`res-${n}`).mt(6).px(8).py(6).gap(6).items_center().rounded(6).border_1().border_color(t.border).bg(t.surface).cursor_pointer().hover(e => e.bg(t.hover)).tooltip(l.link).on_click((_e, cx) => this.open(l.link))
        .child(svg(icon(this.resultKind(i, l) || "document")).size(13).flex_none().text_color(t.dim))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(linkLabel(l.link)))
        .child(div().flex_none().text_size(11).font_medium().text_color(t.accent).child("Open")) : null;
      const last = n === i.lines.length - 1;
      return h_flex().flex_none().gap(10).items_stretch()
        .child(v_flex().w(16).flex_none().items_center().child(div().size(16).mt(1).flex_none().flex().items_center().justify_center().text_color(color).child(svg(icon(glyph)).size(13).when(type === "run", el => el.spin(1000)))).when(!last, el => el.child(div().w(1).flex_1().min_h(8).mt(2).bg(t.border))))
        .child(v_flex().flex_1().min_w(0).gap(1).pb(last ? 0 : 12).child(div().text_size(12).text_color(t.foreground).child(stepText(l)))
          .child(h_flex().gap(4).text_size(11).text_color(t.dim).child(l.at).when(Boolean(i.confidence === "low" && /classified/.test(l.verb)), e => e.child("· A guess: check it")))
          .when(Boolean(result), e => e.child(result)));
    });
    const actions = [];
    if (i.status === "draft") actions.push(button(openLabel(i), (_e, cx) => this.action("open", i, cx), true), button("File", (_e, cx) => this.action("file", i, cx)));
    if (i.status === "failed") actions.push(button("Try again", (_e, cx) => this.action("retry", i, cx), true), button("Watch agent", (_e, cx) => this.action("watch", i, cx)), button("File", (_e, cx) => this.action("file", i, cx)));
    if (["working", "classifying", "unclassified"].includes(i.status)) actions.push(
      button("Pause", (_e, cx) => this.action("pause", i, cx)),
      button("Stop", (_e, cx) => this.action("stop", i, cx)),
      button("Correct…", () => this.text.focus()),
      ...(i.agent ? [button("Watch agent", (_e, cx) => this.action("watch", i, cx))] : []));
    if (i.status === "paused") actions.push(button("Resume", (_e, cx) => this.action("resume", i, cx), true));
    if (i.status === "kept") actions.push(button("Make it a task", (_e, cx) => this.action("task", i, cx), true), button("File", (_e, cx) => this.action("file", i, cx)));
    if (i.status === "done") actions.push(button("File", (_e, cx) => this.action("file", i, cx)));
    if (this.pendingControl) {
      actions.splice(0, actions.length, div().text_size(11).text_color(t.muted).child("Applying action…"));
    } else if (this.confirmDelete === i.path) {
      actions.splice(0, actions.length,
        div().text_size(11).text_color(t.muted).child("Stop any active run and move this item to Inbox trash?"),
        button("Cancel", (_e, cx) => { this.confirmDelete = null; cx.notify(); }),
        button("Move to trash", (_e, cx) => this.action("delete", i, cx), true));
    } else {
      actions.push(button("Delete…", (_e, cx) => { this.confirmDelete = i.path; cx.notify(); }));
    }
    const fact = (label, value, extra) => h_flex().items_center().gap(6).child(div().w(88).flex_none().text_size(11).font_medium().text_color(t.dim).child(label)).child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(value || "Not sorted yet")).when(Boolean(extra), e => e.child(extra));
    const areaExtra = h_flex().gap(6).items_center().when(i.confidence === "low", e => e.child(div().text_size(11).text_color(t.dim).tooltip("A guess: check it").child("A guess"))).child(div().text_size(11).text_color(t.accent).cursor_pointer().tooltip("Ask the agent to change this area").on_click((_e, cx) => { this.text.set_value("Change the area to "); this.text.focus(); }).child("Change"));
    const header = h_flex().h(40).flex_none().gap(6).items_center().px(8).border_b_1().border_color(t.border)
      .child(this.iconBtn(t, "chevron-left", "Back", (_e, cx) => { this.selected = null; this.confirmDelete = null; cx.notify(); }))
      .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(i.title || "Sorting…"))
      .child(this.chip(t, i));
    const facts = v_flex().flex_none().px(12).pt(12).pb(10).gap(14)
      .child(v_flex().p(10).gap(6).rounded(8).border_1().border_color(t.border).bg(t.surface).text_size(13).text_color(t.foreground)
        .child(i.person).child(div().text_size(11).text_color(t.dim).child(`You wrote this at ${time(i.created)}, in ${i.context_space || "unknown space"}`)))
      .child(v_flex().gap(6).children([fact("Belongs to", i.area, areaExtra), fact("Kind", titleCase(i.kind)), fact("Agent may", LEVELS[i.level] || titleCase(i.level)), fact("File", shortPath(i.path))]));
    const timeline = v_flex().id("inbox-timeline").flex_1().min_h(0).px(12).overflow_y_scrollbar().track_scroll(this.timelineScroll)
      .children(lines).child(div().h(16).flex_none());
    if (this.timelinePath !== i.path) {
      this.timelinePath = i.path;
      // Reveal the spacer after the last entry, even if the entry itself is tall.
      this.timelineScroll.scroll_to_item(lines.length);
    }
    return v_flex().flex_1().min_h(0).children([header, facts,
      div().flex_none().px(12).pt(6).pb(8).border_t_1().border_color(t.border).text_size(11).font_medium().text_color(t.dim).child("What happened"),
      timeline,
      ...(actions.length ? [h_flex().flex_none().flex_wrap().p(10).gap(6).border_t_1().border_color(t.border).bg(t.surface).children(actions)] : [])]);
  }
  composer(t, cx, detail) {
    const placeholder = detail ? "Tell the agent what to do next with this…" : "New item, or an instruction about your inbox…";
    const field = h_flex().gap(6).items_end().border_1().border_color(t.input).rounded(8).bg(t.surface).p(4)
      .child(Textarea.new(detail ? this.text : this.listText).h(48).flex_1())
      .child(div().size(28).flex().items_center().justify_center().rounded(6).bg(t.solid).text_color(t.solid_foreground).cursor_pointer().on_click((_e, cx) => detail ? this.submit(cx) : this.submitList(cx)).child(svg(icon("up")).size(13)));
    const hint = h_flex().pt(5).px(2).gap(8).text_size(10).text_color(t.dim)
      .child(h_flex().gap(4).items_center().child(div().border_1().border_color(t.border).rounded(4).px(4).child("⌘L")).child("instruct the agent"))
      .child("dictation types here too");
    return v_flex().flex_none().p(8).border_t_1().border_color(t.border).bg(t.surface).child(field).child(hint);
  }
  renderCapture() {
    const t = theme(), s = spaces().find(x => x.id === focused()?.space), close = () => closeOverlay(props().overlay);
    return v_flex().bg(t.popover).border_1().border_color(t.border).rounded(12).p(6).child(Textarea.new(this.capture).h(90)).child(h_flex().h(32).px(8).gap(6).items_center().border_t_1().border_color(t.border).text_size(11).text_color(t.dim).child(div().flex_1().child(`From  ${s?.name || "No space"}`)).child("↵ save · ⇧↵ new line · esc").on_key_down((e, c) => { if (e.keystroke === "escape") close(); }));
  }
}
