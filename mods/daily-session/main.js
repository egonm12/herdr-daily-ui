import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, InputState } from "gpui-base";
import { appHome, terminals, focused, agents, spaces, theme, props, readTextFile, exec, home, openOverlay, closeOverlay, checking, watchFolder, run, settings, window } from "herdr";
import { statusChip, spinner } from "./status.js";
import { parseLines, activePath, makeTurns, timeLabel, firstLine } from "./transcript.js";
import { generateSummary } from "./summary.js";
import { listShots, cleanupShots, keepShot } from "./shots.js";
import { extractOutcomes, extractLinks } from "./outcomes.js";
import { openLink, linkKey } from "./links.js";
import { sessionPanel, fullLinksPanel } from "./panel.js";

const sessionPath = value => value?.startsWith("/") ? value : value ? `${home()}/${value}` : null;

// Transcripts run to many MB of tool output, past readTextFile's 1 MiB.
// slim.pl keeps what the panel reads; a very long session keeps its tail.
// It reads from a byte offset, so after the first load only the lines the
// agent appended are read and parsed. `start` differs from `from` when the
// file was rewritten and slim.pl started over.
const MAX = 3 * 1024 * 1024;
async function readSession(file, from = 0) {
  const out = await exec("perl", [`${appHome()}/mods/daily-session/slim.pl`, file, String(from)], { timeout: 20000 });
  if (out.code !== 0) throw new Error("Sessie niet gevonden.");
  let text = out.stdout ?? "";
  if (text.length > MAX) text = text.slice(text.indexOf("\n", text.length - MAX) + 1);
  const entries = parseLines(text);
  const mark = entries.at(-1)?.type === "__offset" ? entries.pop() : null;
  return { entries, offset: mark?.offset ?? from, start: mark?.start ?? from };
}

// Sessions kept in memory, so switching back to a tab shows at once.
const CACHED = 8;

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
    if (_props?.view === "compare") { this.compareFocus = cx.focus_handle(); this.compareFocus.focus(); }
    this.tab = "session"; this.scroll = ScrollHandle.new(); this.file = null; this.rows = []; this.turns = [];
    this.shots = []; this.summary = null; this.loading = false; this.summaryLoading = false; this.error = null;
    this.cache = new Map();
    this.expanded = null; this.selected = []; this.openEpisodes = {}; this.openPrompts = {}; this.showAllDigest = false; this.showProposal = false;
    this.showAllLinks = false; this.linkGone = {}; this.linksFocus = cx.focus_handle();
    this.linkSearch = InputState.new({ placeholder: "Zoek op naam, bron of pad" });
    this.linkSearch.on("change", (_e, cx) => cx.notify());
    this.linkSearch.on("focus", (_e, cx) => { this.linkSearchFocused = true; cx.notify(); });
    this.linkSearch.on("blur", (_e, cx) => { this.linkSearchFocused = false; cx.notify(); });
    this.refresh(cx);
    // Leaving the Herdr window counts as looking away too. A data poll, not
    // an animation: it only redraws when the window comes back.
    if (!checking() && !props()?.view) cx.timer.every(3000, timerCx => { if (this.noteActive()) timerCx.notify(); });
  }

  // Records when the window lost focus as "je keek om" for the session
  // shown then. Returns true when the window just came back.
  noteActive() {
    const active = window()?.active ?? true;
    const was = this.wasActive ?? true;
    this.wasActive = active;
    if (was && !active && this.watching && !checking()) {
      localStorage.setItem(`daily-session.looked.${this.watching}`, String(Date.now()));
      this.showAllDigest = false; this.showProposal = false;
    }
    return !was && active;
  }

  // Loads the focused agent's session in three steps, each shown as soon as
  // it is ready: transcript, then shots, then the summary. A newer load
  // (another agent focused) makes older ones drop their results.
  refresh(cx, force = false) {
    const agent = this.shownAgent();
    const path = this.currentPath();
    const key = `daily-session.summary.v2.${path}`;
    const storedSummary = () => { try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; } };
    if (path !== this.file) {
      if (this.showAllLinks) this.linkSearch.blur();
      this.linkGone = {}; this.showAllLinks = false;
      Object.assign(this, { file: path, summary: null, rows: [], turns: [], shots: [], error: null, sessionId: null, cwd: "", sessionName: "" });
      Object.assign(this, { openEpisodes: {}, openPrompts: {}, showAllDigest: false, showProposal: false });
      // Show what we already know right away; the read below adds what's new.
      const hit = path && this.cache.get(path);
      if (hit) Object.assign(this, hit.view);
      if (path) this.summary = storedSummary()?.summary ?? null;
      this.watch?.cancel();
    }
    // No cx.notify() here: render calls this, and it draws the new state itself.
    if (!path) return;
    const token = (this.loadToken = (this.loadToken ?? 0) + 1);
    const current = () => token === this.loadToken;
    cx.spawn(async taskCx => {
      try {
        const prev = this.cache.get(path);
        const top = prev?.top ?? await topSession(path);
        const read = await readSession(top, prev?.offset ?? 0);
        if (!current()) return;
        const fresh = !prev || read.start !== prev.offset;
        const entries = fresh ? read.entries : read.entries.length ? prev.entries.concat(read.entries) : prev.entries;
        let view = prev?.view;
        if (fresh || read.entries.length) {
          const { active } = activePath(entries);
          const head = entries.find(entry => entry.type === "session");
          view = {
            ...view,
            rows: active, turns: makeTurns(active), sessionId: head?.id ?? null,
            cwd: head?.cwd ?? focused()?.cwd ?? "",
            sessionName: entries.filter(entry => entry.type === "session_info").at(-1)?.name ?? "",
            spaceName: spaces().find(space => space.id === agent?.space)?.name ?? "",
          };
          Object.assign(this, view);
          taskCx.notify();
        }
        const entry = { top, entries, offset: read.offset, view, shotsAt: prev?.shotsAt ?? 0 };
        this.cache.delete(path); this.cache.set(path, entry);
        if (this.cache.size > CACHED) this.cache.delete(this.cache.keys().next().value);

        // Shots change rarely: list them on first load, then at most once a minute.
        if (force || Date.now() - entry.shotsAt > 60000) {
          const listed = await listShots(this.cwd || path.slice(0, path.lastIndexOf("/")));
          if (!current()) return;
          entry.shotsAt = Date.now();
          entry.view = view = { ...view, shotsFolder: listed.folder, shots: listed.shots };
          Object.assign(this, { shotsFolder: listed.folder, shots: listed.shots });
          taskCx.notify();
          if (!checking()) await cleanupShots(this.shotsFolder, this.shots);
        }

        const count = this.turns.filter(turn => turn.role === "user").length;
        const cached = storedSummary();
        if (cached?.summary) this.summary = cached.summary;
        const stale = !cached?.summary || force || count - cached.count >= 3;
        if (count >= 3 && stale && !checking() && this.summaryFor !== path) {
          this.summaryFor = path;
          taskCx.notify();
          try {
            const summary = await generateSummary(view.rows);
            localStorage.setItem(key, JSON.stringify({ summary, count }));
            if (this.file === path) { this.summary = summary; this.error = null; }
          } catch (error) {
            if (this.file === path) this.error = `Samenvatten mislukt: ${String(error?.message ?? error).slice(0, 200)}`;
          } finally { this.summaryFor = null; }
        }
      } catch (error) {
        if (current()) this.error = String(error?.stack ?? error?.message ?? error).slice(0, 600);
      }
      taskCx.notify();
    });
    if (!checking() && !this.watchStarted) {
      this.watchStarted = true;
      cx.spawn(async taskCx => {
        // Other sessions in the same folder change all the time: only
        // refresh for this session's own file (or a whole-folder event).
        for (;;) {
          const file = this.file;
          if (!file) break;
          const top = this.cache.get(file)?.top ?? file;
          const dir = top.slice(0, top.lastIndexOf("/"));
          let changed;
          try { this.watch = watchFolder(dir); changed = await this.watch; } catch { break; }
          if (this.file !== file) continue;
          if (changed.some(p => p === top || p === dir || p === `${dir}/`)) this.refresh(taskCx);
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

  // Opens nearly window-sized, with the image's own pixel size so the
  // viewer can fit it and zoom to 100%.
  openShot(shot, cx) { cx.spawn(async () => this.shotOverlay(shot)); }
  async windowSize() {
    try {
      const b = JSON.parse(await readTextFile(`${appHome()}/window.json`)).bounds;
      const z = settings().zoom || 1;
      if (b?.length === 4) return { w: b[2] / z, h: b[3] / z };
    } catch {}
    return { w: 1400, h: 900 };
  }
  async imageSize(file) {
    try {
      const out = await exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", file]);
      const w = +out.stdout.match(/pixelWidth:\s*(\d+)/)?.[1], h = +out.stdout.match(/pixelHeight:\s*(\d+)/)?.[1];
      if (w && h) return { w, h };
    } catch {}
    return null;
  }
  async shotOverlay(shot) {
    const win = await this.windowSize(), size = await this.imageSize(shot.image);
    openOverlay({ mod: "daily-session", kind: "dialog", width: Math.round(win.w * 0.92), height: Math.round(win.h * 0.9), props: { view: "shot", shot, size } });
  }
  openCompare(shots = this.shots.filter(shot => this.selected.includes(shot.image)), cx) {
    if (shots.length !== 2) return;
    const go = async () => {
      const win = await this.windowSize(), size = await this.imageSize(shots[0].image);
      openOverlay({ mod: "daily-session", kind: "dialog", width: Math.round(win.w * 0.92), height: Math.round(win.h * 0.9), props: { view: "compare", shots, size } });
    };
    if (cx) cx.spawn(go); else go();
  }

  // Opens a Links row (reveal: show in Finder instead). Rows whose file is
  // gone are remembered so they show muted.
  openLinkRow(link, cx, reveal = false) {
    this.linksFocus.focus();
    cx.spawn(async cx2 => {
      try {
        const result = await openLink(link, { cwd: this.cwd, reveal });
        if (result === "gone") this.linkGone[linkKey(link)] = true;
      } catch {}
      cx2.notify();
    });
  }
  // The session of the focused agent. When focus moves to a pane without a
  // session in the same space (a file opened from a Links row, a viewer, a
  // plain shell), the panel stays on the session it showed.
  currentPath() {
    const focus = focused(), agent = agents().find(item => item.address === focus?.agent);
    const terminal = terminals().find(item => item.address === agent?.address || item.address === focus?.terminal);
    const path = sessionPath(terminal?.labels?.["pi.session"]);
    if (path) {
      this.shown = { path, agent: agent?.address ?? terminal?.address, space: focus?.space?.id ?? focus?.space };
      return path;
    }
    const space = focus?.space?.id ?? focus?.space;
    const stillThere = this.shown && terminals().some(item => item.address === this.shown.agent);
    if (stillThere && space === this.shown.space) return this.shown.path;
    return path;
  }
  // The agent whose session is shown, also while focus is on another pane.
  shownAgent() {
    const focus = focused()?.agent;
    return agents().find(item => item.address === focus) ?? agents().find(item => item.address === this.shown?.agent);
  }

  // Seed the first paint once, then let GPUI interpolate to full opacity.
  reveal(cx, keys) {
    if (!keys.length || checking() || window()?.visible === false) return;
    const motion = this.sessionMotion;
    const batch = Symbol();
    for (const key of keys) motion.entering.set(key, batch);
    cx.timer.after(36, timerCx => {
      if (motion !== this.sessionMotion) return;
      for (const key of keys) if (motion.entering.get(key) === batch) motion.entering.delete(key);
      timerCx.notify();
    });
  }

  updateMotion(cx) {
    const ids = new Set(this.links.map(linkKey));
    if (this.sessionMotion?.file !== this.file) {
      this.sessionMotion = { file: this.file, full: this.showAllLinks, ids, entering: new Map() };
      return;
    }
    const motion = this.sessionMotion;
    const navigating = motion.full !== this.showAllLinks;
    const added = [...ids].filter(id => !motion.ids.has(id));
    motion.ids = ids;
    motion.full = this.showAllLinks;
    this.reveal(cx, navigating ? ["view"] : added.map(id => `row:${id}`));
  }

  render(cx) {
    const t = theme(), p = props() ?? {};
    if (!p.view && this.currentPath() !== this.file) this.refresh(cx);
    if (p.view === "shot") return this.renderShot(t, p);
    if (p.view === "compare") return this.renderCompare(t, p, cx);
    if (p.view === "shot-menu") return this.renderShotMenu(t, p);
    if (!this.file) return v_flex().size_full().p(14).gap(8).child(div().text_size(12).text_color(t.muted).child("Deze agent heeft nog geen sessielabel. Start pi opnieuw of typ /reload."));
    const agent = this.shownAgent();
    this.noteActive();
    this.trackLook(agent);
    // Only recompute when the transcript or the shots changed.
    if (this.outcomesFor?.rows !== this.rows || this.outcomesFor?.shots !== this.shots) {
      this.outcomesFor = { rows: this.rows, shots: this.shots, list: extractOutcomes(this.rows, this.cwd || "", home(), this.sessionShots()) };
    }
    const outcomes = this.outcomesFor.list;
    if (this.linksFor?.rows !== this.rows) this.linksFor = { rows: this.rows, list: extractLinks(this.rows, this.cwd || "", home()) };
    this.links = this.linksFor.list;
    this.updateMotion(cx);
    const body = this.showAllLinks ? fullLinksPanel(t, this) : sessionPanel({ state: this, t, agent, outcomes, run, statusChip, spinner });
    const entering = this.sessionMotion.entering.has("view");
    const page = this.showAllLinks ? "links" : "overview";
    return v_flex().id("daily-session-root").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground)
      .child(v_flex().id(`session-content-${page}`).relative().flex_1().min_h(0)
        .left(entering ? (this.showAllLinks ? 12 : -12) : 0)
        .opacity(entering ? 0.7 : 1)
        .transition("left", { duration: 230, easing: "ease-out" })
        .transition("opacity", { duration: 190, easing: "ease-out" }).child(body));
  }

  renderShotMenu(t, p) {
    const done = async (command, args) => { await exec(command, args); closeOverlay(p.overlay); };
    return v_flex().p(6).gap(2).children([
      ...[["Toon in Finder", () => done("open", ["-R", p.shot.image])], ["Kopieer pad", () => done("pbcopy", [p.shot.image])], ["Bewaar", async () => { await keepShot(p.shot); closeOverlay(p.overlay); }]].map(([label, action]) => div().h(28).px(8).items_center().text_size(11).cursor_pointer().hover(el=>el.bg(t.hover)).on_click(action).child(label))
    ]);
  }

  // Shot viewer: fits the image, pinch zooms around the fingers, two-finger
  // scroll pans while zoomed, double-click switches between fit and 100%.
  renderShot(t, p) {
    const stage = this.stage ?? { width: 0, height: 0 };
    const img = p.size ?? { w: stage.width || 1, h: stage.height || 1 };
    const fit = stage.width && stage.height ? Math.min(stage.width / img.w, stage.height / img.h, 1) : 1;
    const zoom = this.zoom ?? 1; // 1 = fit
    const scale = fit * zoom, w = img.w * scale, h = img.h * scale;
    const clamp = () => {
      const s = fit * (this.zoom ?? 1), mx = Math.max(0, (img.w * s - stage.width) / 2), my = Math.max(0, (img.h * s - stage.height) / 2);
      this.pan = { x: Math.max(-mx, Math.min(mx, this.pan?.x ?? 0)), y: Math.max(-my, Math.min(my, this.pan?.y ?? 0)) };
    };
    // Zoom to `next`, keeping the point under (px, py) in the stage still.
    const zoomTo = (next, px, py) => {
      const prev = this.zoom ?? 1;
      next = Math.max(1, Math.min(next, 8 / fit));
      const cx0 = (px ?? stage.width / 2) - stage.width / 2, cy0 = (py ?? stage.height / 2) - stage.height / 2;
      const k = next / prev, pan = this.pan ?? { x: 0, y: 0 };
      this.pan = { x: cx0 - (cx0 - pan.x) * k, y: cy0 - (cy0 - pan.y) * k };
      this.zoom = next; clamp();
    };
    const local = e => e.local_position ?? (e.bounds ? { x: e.position.x - e.bounds.origin.x, y: e.position.y - e.bounds.origin.y } : {});
    const pan = this.pan ?? { x: 0, y: 0 };
    const percent = Math.round(scale * 100);
    return v_flex().size_full().p(12).gap(8).children([
      h_flex().items_center().gap(12).children([
        div().flex_1().min_w(0).truncate().text_size(13).font_medium().child(p.shot.title),
        div().id("shot-zoom").text_size(11).text_color(t.muted).cursor_pointer()
          .on_click((_e, cx) => { this.zoom = 1; this.pan = { x: 0, y: 0 }; cx.notify(); })
          .child(zoom > 1 ? `${percent}% · terug naar passend` : `${percent}%`),
        div().id("shot-close").cursor_pointer().on_click(() => closeOverlay(p.overlay)).child("×"),
      ]),
      div().id("shot-stage").relative().flex_1().min_h(0).overflow_hidden().rounded(6).bg(t.canvas)
        .when(zoom > 1, el => el.cursor_grab())
        .on_size_change((size, cx) => {
          const z = settings().zoom || 1;
          this.stage = { width: size.width / z, height: size.height / z }; clamp(); cx.notify();
        })
        .on_pinch((e, cx) => { const l = local(e), z = settings().zoom || 1; zoomTo((this.zoom ?? 1) * (1 + e.delta), l.x / z, l.y / z); cx.notify(); })
        .on_scroll_wheel((e, cx) => {
          const z = settings().zoom || 1;
          if (e.modifiers.platform || e.modifiers.control) {
            const l = local(e); zoomTo((this.zoom ?? 1) * Math.exp(-e.delta.y / 300), l.x / z, l.y / z);
          } else if ((this.zoom ?? 1) > 1) {
            this.pan = { x: (this.pan?.x ?? 0) + e.delta.x / z, y: (this.pan?.y ?? 0) + e.delta.y / z }; clamp();
          } else return;
          cx.notify();
        })
        .on_mouse_down("left", (e, cx) => { this.drag = { x: e.position.x, y: e.position.y, pan: { ...(this.pan ?? { x: 0, y: 0 }) } }; })
        .on_mouse_move((e, cx) => {
          if (!this.drag || e.pressed_button !== "left" || (this.zoom ?? 1) <= 1) return;
          const z = settings().zoom || 1;
          this.pan = { x: this.drag.pan.x + (e.position.x - this.drag.x) / z, y: this.drag.pan.y + (e.position.y - this.drag.y) / z }; clamp(); cx.notify();
        })
        .on_mouse_up("left", () => { this.drag = null; })
        .on_click((e, cx) => {
          if (e.click_count !== 2) return;
          const l = local(e), z = settings().zoom || 1;
          if ((this.zoom ?? 1) > 1) { this.zoom = 1; this.pan = { x: 0, y: 0 }; } else zoomTo(1 / fit, l.x / z, l.y / z);
          cx.notify();
        })
        .child(image(p.shot.thumb ?? p.shot.image).absolute().w(w).h(h)
          .left(stage.width / 2 - w / 2 + pan.x).top(stage.height / 2 - h / 2 + pan.y)),
      div().text_size(11).text_color(t.muted).child(p.shot.note),
    ]);
  }

  // Before/after slider: both shots fitted in the same box, the left one
  // clipped at the slider. Drag, click or use the arrow keys to move it.
  renderCompare(t, p, cx) {
    const [left, right] = this.swapped ? [p.shots[1], p.shots[0]] : p.shots;
    const close = () => closeOverlay(p.overlay);
    const stage = this.stage ?? { width: 0, height: 0 };
    const img = p.size ?? { w: stage.width || 1, h: stage.height || 1 };
    const fit = stage.width && stage.height ? Math.min(stage.width / img.w, stage.height / img.h, 1) : 0;
    const w = img.w * fit, h = img.h * fit, x0 = (stage.width - w) / 2, y0 = (stage.height - h) / 2;
    const slider = this.slider ?? 50;
    const setFrom = (e, cx) => {
      const z = settings().zoom || 1, lx = (e.local_position?.x ?? 0) / z;
      if (w) { this.slider = Math.max(0, Math.min(100, (lx - x0) / w * 100)); cx.notify(); }
    };
    const photo = shot => image(shot.thumb ?? shot.image).w(w).h(h);
    return v_flex().id("daily-session-compare").size_full().p(12).gap(8)
      .when(!!this.compareFocus, el => el.track_focus(this.compareFocus))
      .on_key_down((e, cx) => {
        const k = e.keystroke;
        if (k === "left") this.slider = Math.max(0, slider - 2);
        else if (k === "right") this.slider = Math.min(100, slider + 2);
        else if (k === "escape") return close();
        else return;
        cx.notify();
      })
      .children([
        h_flex().items_center().gap(12).children([
          div().flex_1().min_w(0).truncate().text_size(13).font_medium().child(`${left.title} \u00b7 ${right.title}`),
          div().id("compare-swap").text_size(11).text_color(t.muted).cursor_pointer().hover(el => el.text_color(t.foreground))
            .on_click((_e, cx) => { this.swapped = !this.swapped; cx.notify(); }).child("Wissel"),
          div().id("compare-close").cursor_pointer().on_click(() => close()).child("\u00d7"),
        ]),
        div().id("compare-stage").relative().flex_1().min_h(0).overflow_hidden().rounded(6).bg(t.canvas).cursor_col_resize()
          .on_size_change((size, cx) => { const z = settings().zoom || 1; this.stage = { width: size.width / z, height: size.height / z }; cx.notify(); })
          .on_mouse_down("left", (e, cx) => { this.dragging = true; setFrom(e, cx); })
          .on_mouse_move((e, cx) => { if (this.dragging && e.pressed_button === "left") setFrom(e, cx); })
          .on_mouse_up("left", () => { this.dragging = false; })
          .when(w > 0, el => el.children([
            div().absolute().left(x0).top(y0).w(w).h(h).child(photo(right)),
            div().absolute().left(x0).top(y0).w(w * slider / 100).h(h).overflow_hidden().child(photo(left)),
            div().absolute().top(y0).h(h).left(x0 + w * slider / 100 - 1).w(2).bg(t.accent),
          ])),
        h_flex().justify_between().text_size(11).text_color(t.dim).children([
          div().child(`${left.title}${left.date ? " \u00b7 " + left.date : ""}`),
          div().child("\u2190 / \u2192"),
          div().child(`${right.title}${right.date ? " \u00b7 " + right.date : ""}`),
        ]),
      ]);
  }
}
