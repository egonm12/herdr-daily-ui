import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { appHome, terminals, focused, agents, spaces, theme, props, readTextFile, exec, home, openOverlay, closeOverlay, checking, watchFolder, run } from "herdr";
import { statusChip, spinner } from "./status.js";
import { parseTranscript, makeTurns, timeLabel, firstLine } from "./transcript.js";
import { generateSummary } from "./summary.js";
import { listShots, cleanupShots, keepShot } from "./shots.js";
import { extractOutcomes } from "./outcomes.js";
import { sessionPanel } from "./panel.js";

const sessionPath = value => value?.startsWith("/") ? value : value ? `${home()}/${value}` : null;

// Transcripts run to many MB of tool output, past readTextFile's 1 MiB.
// slim.pl keeps what the panel reads; a very long session keeps its tail.
const MAX = 3 * 1024 * 1024;
async function readSession(file) {
  const out = await exec("perl", [`${appHome()}/mods/daily-session/slim.pl`, file], { timeout: 20000 });
  if (out.code !== 0) throw new Error("Sessie niet gevonden.");
  const text = out.stdout ?? "";
  return text.length > MAX ? text.slice(text.indexOf("\n", text.length - MAX) + 1) : text;
}

// Older labels can point at a subagent's session (subagents inherited the
// terminal id). Its path holds the parent session id right after the first
// "/subagents/": find the parent's own file next to that folder.
async function topSession(path) {
  const cut = path?.indexOf("/subagents/") ?? -1;
  if (cut < 0) return path;
  const dir = path.slice(0, cut), id = path.slice(cut + 11).split("/")[0];
  const found = await exec("find", [dir, "-maxdepth", "1", "-name", `*_${id}.jsonl`]);
  return found.stdout?.trim().split("\n")[0] || path;
}

export default class DailySession extends View {
  init(_props, cx) {
    this.tab = "session"; this.scroll = ScrollHandle.new(); this.file = null; this.rows = []; this.turns = [];
    this.shots = []; this.summary = null; this.loading = false; this.summaryLoading = false; this.error = null;
    this.expanded = null; this.selected = []; this.openEpisodes = {}; this.openPrompts = {}; this.showAllDigest = false; this.showProposal = false;
    this.refresh(cx);
  }

  // Loads the focused agent's session in three steps, each shown as soon as
  // it is ready: transcript, then shots, then the summary. A newer load
  // (another agent focused) makes older ones drop their results.
  refresh(cx, force = false) {
    const agent = agents().find(item => item.address === focused()?.agent);
    const path = this.currentPath();
    if (path !== this.file) {
      Object.assign(this, { file: path, summary: null, rows: [], turns: [], shots: [], error: null, sessionId: null, cwd: "" });
      Object.assign(this, { openEpisodes: {}, openPrompts: {}, showAllDigest: false, showProposal: false });
    }
    if (!path) { cx.notify(); return; }
    const token = (this.loadToken = (this.loadToken ?? 0) + 1);
    const current = () => token === this.loadToken;
    cx.spawn(async taskCx => {
      try {
        const raw = await readSession(await topSession(path));
        if (!current()) return;
        const parsed = parseTranscript(raw);
        const head = parsed.entries.find(entry => entry.type === "session");
        this.rows = parsed.active; this.turns = makeTurns(parsed.active);
        this.sessionId = head?.id ?? null;
        this.cwd = head?.cwd ?? focused()?.cwd ?? "";
        this.sessionName = parsed.entries.filter(entry => entry.type === "session_info").at(-1)?.name ?? "";
        this.spaceName = spaces().find(space => space.id === agent?.space)?.name ?? "";
        taskCx.notify();

        const listed = await listShots(this.cwd || path.slice(0, path.lastIndexOf("/")));
        if (!current()) return;
        this.shotsFolder = listed.folder; this.shots = listed.shots;
        taskCx.notify();
        if (!checking()) await cleanupShots(this.shotsFolder, this.shots);

        const count = this.turns.filter(turn => turn.role === "user").length;
        const key = `daily-session.summary.v2.${path}`;
        let cached = null;
        try { cached = JSON.parse(localStorage.getItem(key) || "null"); } catch {}
        if (cached?.summary) this.summary = cached.summary;
        const stale = !cached?.summary || force || count - cached.count >= 3;
        if (count >= 3 && stale && !checking() && this.summaryFor !== path) {
          this.summaryFor = path;
          taskCx.notify();
          try {
            const summary = await generateSummary(parsed.active);
            localStorage.setItem(key, JSON.stringify({ summary, count }));
            if (this.file === path) { this.summary = summary; this.error = null; }
          } catch (error) {
            if (this.file === path) this.error = `Samenvatten mislukt: ${String(error?.message ?? error).slice(0, 200)}`;
          } finally { this.summaryFor = null; }
        }
      } catch (error) {
        if (current()) this.error = String(error?.message ?? error);
      }
      taskCx.notify();
    });
    if (!checking() && !this.watchStarted) {
      this.watchStarted = true;
      cx.spawn(async taskCx => {
        for (;;) {
          const file = this.file;
          if (!file) break;
          try { await watchFolder(file.slice(0, file.lastIndexOf("/"))); } catch { break; }
          if (this.file === file) this.refresh(taskCx);
        }
        this.watchStarted = false;
      });
    }
  }

  title() { return this.summary?.title || this.sessionName || "Sessie"; }

  sessionShots() {
    const id = this.sessionId;
    return id ? this.shots.filter(shot => shot.session === id) : [];
  }

  // "Je keek om": the moment this session last lost focus. Read before
  // updating, so returning to an agent shows what happened while away.
  lookedAt() { return Number(localStorage.getItem(`daily-session.looked.${this.file}`) || 0) || null; }

  trackLook(agent) {
    const here = this.file;
    if (this.watching && this.watching !== here && !checking()) {
      localStorage.setItem(`daily-session.looked.${this.watching}`, String(Date.now()));
      this.showAllDigest = false; this.showProposal = false;
    }
    this.watching = agent ? here : null;
  }

  openShot(shot) { openOverlay({ mod: "daily-session", kind: "dialog", width: 900, height: 700, props: { view: "shot", shot } }); }
  openCompare(shots = this.shots.filter(shot => this.selected.includes(shot.image))) {
    if (shots.length === 2) openOverlay({ mod: "daily-session", kind: "dialog", width: 900, height: 700, props: { view: "compare", shots } });
  }

  currentPath() {
    const focus = focused(), agent = agents().find(item => item.address === focus?.agent);
    const terminal = terminals().find(item => item.address === agent?.address || item.address === focus?.terminal);
    return sessionPath(terminal?.labels?.["pi.session"]);
  }

  render(cx) {
    const t = theme(), p = props() ?? {};
    if (!p.view && this.currentPath() !== this.file) this.refresh(cx);
    if (p.view === "shot") return this.renderShot(t, p);
    if (p.view === "compare") return this.renderCompare(t, p);
    if (p.view === "shot-menu") return this.renderShotMenu(t, p);
    if (!this.file) return v_flex().size_full().p(14).gap(8).child(div().text_size(12).text_color(t.muted).child("Deze agent heeft nog geen sessielabel. Start pi opnieuw of typ /reload."));
    const agent = agents().find(item => item.address === focused()?.agent);
    this.trackLook(agent);
    const outcomes = extractOutcomes(this.rows, this.cwd || "", home(), this.sessionShots());
    const body = sessionPanel({ state: this, t, agent, outcomes, run, statusChip, spinner });
    return v_flex().id("daily-session-root").size_full().min_h(0).bg(t.background).text_color(t.foreground).child(body);
  }

  renderShotMenu(t, p) {
    const done = async (command, args) => { await exec(command, args); closeOverlay(p.overlay); };
    return v_flex().p(6).gap(2).children([
      ...[["Toon in Finder", () => done("open", ["-R", p.shot.image])], ["Kopieer pad", () => done("pbcopy", [p.shot.image])], ["Bewaar", async () => { await keepShot(p.shot); closeOverlay(p.overlay); }]].map(([label, action]) => div().h(28).px(8).items_center().text_size(11).cursor_pointer().hover(el=>el.bg(t.hover)).on_click(action).child(label))
    ]);
  }

  renderShot(t, p) {
    return v_flex().size_full().p(12).gap(8).children([h_flex().items_center().children([div().flex_1().text_size(13).font_medium().child(p.shot.title), div().cursor_pointer().on_click(()=>closeOverlay(p.overlay)).child("×")]), div().flex_1().min_h(0).items_center().justify_center().child(image(p.shot.image).max_w_full().max_h_full()), div().text_size(11).text_color(t.muted).child(p.shot.note)]);
  }

  renderCompare(t, p) {
    const [left,right]=p.shots, close=()=>closeOverlay(p.overlay), photo=shot=>div().absolute().inset_0().child(image(shot.thumb??shot.image).w_full().h_full());
    this.focus ??= this.focus_handle();
    return v_flex().id("daily-session-compare").size_full().p(12).gap(8).track_focus(this.focus).on_key_down((event,cx)=>{if(event.keystroke==="left")this.slider=Math.max(0,(this.slider??50)-2);if(event.keystroke==="right")this.slider=Math.min(100,(this.slider??50)+2);if(event.keystroke==="escape")close();cx.notify();}).children([
      h_flex().items_center().gap(8).child(div().flex_1().text_size(12).child(`${left.title} · ${left.date??""} / ${right.date??""}`)).child(div().text_size(11).cursor_pointer().on_click((_e,cx)=>{p.shots.reverse();cx.notify();}).child("Wissel")),
      div().id("compare-slider").relative().flex_1().min_h(0).overflow_hidden().rounded(6).children([photo(right),div().absolute().inset_0().w(`${this.slider??50}%`).overflow_hidden().child(image(left.thumb??left.image).w_full().h_full()),div().absolute().top_0().bottom_0().left(`${this.slider??50}%`).w(2).bg(t.accent)]).on_mouse_down("left",(_e,cx)=>{this.dragging=true;cx.notify();}).on_mouse_move((event,cx)=>{if(this.dragging)this.slider=Math.max(0,Math.min(100,event.local_position.x/event.bounds.size.width*100));cx.notify();}).on_mouse_up("left",()=>{this.dragging=false;}),
      h_flex().justify_between().text_size(11).text_color(t.dim).children([div().child(left.date??"Voor"),div().child("← / →"),div().child(right.date??"Na")])
    ]);
  }
}
