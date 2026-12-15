import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { terminals, focused, agents, theme, props, readTextFile, exec, home, openOverlay, closeOverlay, checking, watchFolder } from "herdr";
import { statusChip } from "./status.js";
import { parseTranscript, makeTurns, timeLabel } from "./transcript.js";
import { generateSummary } from "./summary.js";
import { listShots, cleanupShots, keepShot } from "./shots.js";
import { timelineRows } from "./timeline.js";

const icon = (name, size = 14) => svg(`mods/daily-session/${name}.svg`).size(size).flex_none();
const cardLine = (t, title, text) => v_flex().gap(3).child(div().text_size(10).text_color(t.dim).child(title)).child(div().text_size(12).text_color(t.foreground).child(text || "Wordt samengevat…"));
const sessionPath = value => value?.startsWith("/") ? value : value ? `${home()}/${value}` : null;

export default class DailySession extends View {
  init(_props, cx) {
    this.tab = "session"; this.scroll = ScrollHandle.new(); this.file = null; this.rows = []; this.turns = [];
    this.shots = []; this.summary = null; this.loading = false; this.summaryLoading = false; this.error = null;
    this.expanded = null; this.selected = []; this.contextShot = null; this.refresh(cx);
  }

  refresh(cx, force = false) {
    const focusedAgent = agents().find(agent => agent.address === focused()?.agent);
    const terminal = terminals().find(item => item.address === focusedAgent?.address || item.address === focused()?.terminal);
    const path = sessionPath(terminal?.labels?.["pi.session"]);
    if (path !== this.file) { this.file = path; this.summary = null; this.rows = []; this.turns = []; this.error = null; }
    if (!path) { this.shots = []; this.loading = false; cx.notify(); return; }
    if (this.loading && !force) return;
    this.loading = true;
    cx.spawn(async taskCx => {
      try {
        const raw = await readTextFile(path);
        if (!raw) throw new Error("Sessie niet gevonden.");
        const parsed = parseTranscript(raw);
        this.rows = parsed.active; this.turns = makeTurns(parsed.active);
        this.sessionName = parsed.entries.filter(entry => entry.type === "session_info").at(-1)?.name ?? "Sessie";
        const cwd = focused()?.cwd || path.slice(0, path.lastIndexOf("/"));
        const result = await listShots(cwd);
        this.shotsFolder = result.folder; this.shots = result.shots;
        if (!checking()) await cleanupShots(this.shotsFolder, this.shots);
        const count = this.turns.filter(turn => turn.role === "user").length;
        const cacheKey = `daily-session.summary.${path}`;
        let cached = null;
        try { cached = JSON.parse(localStorage.getItem(cacheKey) || "null"); } catch {}
        if (cached?.summary && !force && count - cached.count < 3) this.summary = cached.summary;
        else if (count && !this.summaryLoading && !checking()) {
          this.summaryLoading = true;
          try {
            this.summary = await generateSummary(parsed.active);
            localStorage.setItem(cacheKey, JSON.stringify({ summary: this.summary, count }));
          } catch (error) { this.error = `Samenvatten mislukt: ${String(error?.message ?? error).slice(0, 240)}`; }
          finally { this.summaryLoading = false; }
        }
      } catch (error) { this.error = String(error?.message ?? error); }
      finally { this.loading = false; taskCx.notify(); }
    });
    if (!checking() && !this.watchStarted) {
      this.watchStarted = true;
      cx.spawn(async taskCx => {
        try {
          const watch = watchFolder(path.slice(0, path.lastIndexOf("/")));
          while (!checking()) { const changed = await watch; if (!changed.length) break; this.watchStarted = false; this.refresh(taskCx); break; }
        } catch { this.watchStarted = false; }
      });
    }
  }

  openShot(shot) { openOverlay({ mod: "daily-session", kind: "dialog", width: 900, height: 700, props: { view: "shot", shot } }); }
  openCompare(shots = this.shots.filter(shot => this.selected.includes(shot.image))) {
    if (shots.length !== 2) return;
    openOverlay({ mod: "daily-session", kind: "dialog", width: 900, height: 700, props: { view: "compare", shots } });
  }

  render(cx) {
    const t = theme(), p = props() ?? {};
    if (p.view === "shot") return this.renderShot(t, p);
    if (p.view === "compare") return this.renderCompare(t, p);
    if (p.view === "shot-menu") return this.renderShotMenu(t, p);
    if (!this.file) return v_flex().size_full().p(14).gap(8).child(div().text_size(12).text_color(t.muted).child("Deze agent heeft nog geen sessielabel. Start pi opnieuw of typ /reload."));
    const agent = agents().find(item => item.address === focused()?.agent);
    const turns = timelineRows({ turns: this.turns, shots: this.shots.filter(shot => shot.session && this.file.includes(shot.session)), expanded: this.expanded, setExpanded: value => { this.expanded = value; }, openShot: shot => this.openShot(shot), t, agentStatus: agent?.status });
    return v_flex().id("daily-session-root").size_full().min_h(0).bg(t.background).text_color(t.foreground).children([
      h_flex().flex_none().h(38).px(12).items_center().gap(12).border_b_1().border_color(t.border).children([
        ...[["session", "Sessie"], ["shots", "Shots"]].map(([key, title]) => div().id(`session-tab-${key}`).h_full().items_center().text_size(12).font_medium().text_color(this.tab === key ? t.foreground : t.muted).border_b_1().border_color(this.tab === key ? t.accent : "#00000000").cursor_pointer().on_click((_event, cx) => { this.tab = key; cx.notify(); }).child(title)),
        div().flex_1(), div().cursor_pointer().tooltip("Vernieuw samenvatting").on_click((_event, cx) => this.refresh(cx, true)).child(icon("refresh"))
      ]),
      this.tab === "session" ? this.renderSession(t, turns, agent) : this.renderShots(t)
    ]);
  }

  renderSession(t, turns, agent) {
    const summary = this.summary ?? {};
    return v_flex().flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).p(12).gap(10).children([
      v_flex().gap(8).p(11).rounded(8).bg(t.raised).children([
        h_flex().items_center().gap(6).child(div().flex_1().text_size(12).font_semibold().child(this.sessionName ?? "Sessie")).child(statusChip(t, agent?.status ?? "idle", { compact: true })),
        ...(this.summaryLoading ? [div().text_size(11).text_color(t.dim).child("Samenvatting wordt gemaakt…")] : []),
        ...(this.error ? [div().text_size(11).text_color(t.muted).child(this.error)] : []),
        cardLine(t, "Doel", summary.goal), cardLine(t, "Waar het staat", summary.now), cardLine(t, "Volgende stap", summary.next),
        h_flex().gap(5).children((summary.refs ?? []).map(ref => div().px(7).py(3).rounded_full().bg(t.surface).text_size(10).text_color(t.accent).child(String(ref)))),
        ...(summary.links ?? []).map(link => h_flex().gap(5).text_size(10).children([div().text_color(t.foreground).child(link.url ?? link), div().text_color(t.dim).child(link.time ?? "")]))
      ]), ...turns
    ]);
  }

  renderShots(t) {
    const suggestions = this.shots.reduce((groups, shot) => { const name = shot.title.replace(/\s+(before|after)$/i, ""); (groups[name] ??= []).push(shot); return groups; }, {});
    const pair = Object.values(suggestions).find(group => group.length === 2);
    return v_flex().flex_1().min_h(0).overflow_y_scrollbar().p(12).gap(6).children([
      h_flex().items_center().children([div().flex_1().text_size(12).font_medium().child(`${this.shots.length} shots`), ...(pair ? [div().text_size(10).text_color(t.dim).child("Voor/na gevonden")] : []), div().text_size(11).text_color(t.accent).cursor_pointer().on_click((_e,cx)=>{this.openCompare();cx.notify();}).child("Vergelijk")]),
      ...this.shots.map(shot => h_flex().id(`shot-${shot.image}`).items_center().gap(8).p(7).rounded(6)
        .when(this.selected.includes(shot.image), el => el.bg(t.selected)).hover(el => el.bg(t.hover)).cursor_pointer()
        .on_click((event, cx) => {
          this.selected = event.modifiers.cmd
            ? (this.selected.includes(shot.image) ? this.selected.filter(path => path !== shot.image) : [...this.selected, shot.image])
            : [shot.image];
          cx.notify();
        })
        .on_mouse_down("right", (_event, cx) => {
          openOverlay({ mod: "daily-session", kind: "popup", width: 220, height: 130, props: { view: "shot-menu", shot, overlay: "daily-session-shot-menu" } });
          cx.notify();
        }).children([
        div().w(78).h(52).rounded(5).overflow_hidden().cursor_pointer().on_click((_event, cx) => { this.openShot(shot); cx.stop_propagation(); }).child(image(shot.thumb ?? shot.image).w_full().h_full()),
        v_flex().gap(3).children([div().text_size(12).text_color(t.foreground).child(shot.title),div().text_size(10).text_color(t.dim).child(shot.date ?? ""),div().text_size(11).text_color(t.muted).child(shot.note)]), div().flex_1(), div().text_size(11).text_color(t.accent).child(this.selected.includes(shot.image) ? "Geselecteerd" : "Selecteer")
      ]))
    ]);
  }

  renderShotMenu(t, p) {
    const done = async (command, args) => { await exec(command, args); closeOverlay(p.overlay); };
    return v_flex().p(6).gap(2).children([
      ...[["Toon in Finder", () => done("open", ["-R", p.shot.image])], ["Kopieer pad", () => done("pbcopy", [])], ["Bewaar", async () => { await keepShot(p.shot); closeOverlay(p.overlay); }]].map(([label, action]) => div().h(28).px(8).items_center().text_size(11).cursor_pointer().hover(el=>el.bg(t.hover)).on_click(action).child(label))
    ]);
  }

  renderShot(t, p) {
    const close = () => closeOverlay(p.overlay);
    return v_flex().size_full().p(12).gap(8).children([h_flex().items_center().children([div().flex_1().text_size(13).font_medium().child(p.shot.title), div().cursor_pointer().on_click(close).child("×")]), div().flex_1().min_h(0).items_center().justify_center().child(image(p.shot.image).max_w_full().max_h_full()), div().text_size(11).text_color(t.muted).child(p.shot.note)]);
  }

  renderCompare(t, p) {
    const close = () => closeOverlay(p.overlay), [left, right] = p.shots;
    const photo = shot => div().absolute().inset_0().child(image(shot.thumb ?? shot.image).w_full().h_full());
    return v_flex().id("daily-session-compare").size_full().p(12).gap(8).children([
      h_flex().items_center().gap(8).child(div().flex_1().text_size(12).child(`${left.title} · ${left.date ?? ""} / ${right.date ?? ""}`)).child(div().text_size(11).cursor_pointer().on_click((_e,cx)=>{p.shots.reverse();cx.notify();}).child("Wissel")),
      div().id("compare-slider").relative().flex_1().min_h(0).overflow_hidden().rounded(6).children([photo(right),div().absolute().inset_0().w(`${this.slider ?? 50}%`).overflow_hidden().child(image(left.thumb ?? left.image).w_full().h_full()),div().absolute().top_0().bottom_0().left(`${this.slider ?? 50}%`).w(2).bg(t.accent)]).on_mouse_down("left",(_e,cx)=>{this.dragging=true;cx.notify();}).on_mouse_move((event,cx)=>{if(this.dragging){this.slider=Math.max(0,Math.min(100,event.local_position.x/event.bounds.size.width*100));cx.notify();}}).on_mouse_up("left",()=>{this.dragging=false;}),
      h_flex().justify_between().text_size(10).text_color(t.dim).children([div().child(left.date ?? "Voor"),div().child("← / →"),div().child(right.date ?? "Na")]), div().id("compare-keys").track_focus(this.focus ??= this.focus_handle()).on_key_down((event,cx)=>{if(event.keystroke==="left")this.slider=Math.max(0,(this.slider??50)-2);if(event.keystroke==="right")this.slider=Math.min(100,(this.slider??50)+2);if(event.keystroke==="escape")close();cx.notify();})
    ]);
  }
}
