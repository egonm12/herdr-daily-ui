// Branch: what the focused terminal's branch is doing. A side panel that follows the last
// focused terminal, and a full-screen tab pinned to one pull request.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, ScrollHandle } from "gpui-base";
import { checking, home, focused, panes, spaces, layout, exec, watchFolder, theme, window, props, shared, setShared,
  run, nextCommand, openOverlay, knownAgents, notify } from "herdr";
import { readLocal, findWorktree, localBranches } from "./git.js";
import { loadPr, openPrs, failedLog, rerunFailed, markReady, createPr, GhError } from "./gh.js";
import * as S from "./sections.js";
import { renderFull, loadPicker } from "./full.js";
import { ico } from "./ui.js";

const BASES = "branch.bases", FOLDS = "branch.folds";
const findNode = (node, id) => node?.id === id ? node : (node?.children ?? []).reduce((hit, c) => hit ?? findNode(c, id), null);
const key = (v) => v.mode === "full" ? `pr:${v.fullPr?.repo}#${v.fullPr?.number}` : `${v.activeTarget()?.on ?? ""}|${v.activeTarget()?.cwd ?? ""}`;

export default class Branch extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.mode = p.view === "full" ? "full" : "panel";
    this.fullPr = this.mode === "full" ? { repo: p.repo, number: p.pr } : null;
    this.folder = typeof p.folder === "string" && p.folder ? p.folder : null; this.machine = p.machine ?? null;
    this.last = null; this.pin = null; this.local = null; this.gh = null; this.ghErr = null; this.ghAt = 0; this.localAt = 0;
    this.openLogs = new Set(); this.logs = new Map(); this.showPass = false; this.cmpOpen = false; this.busy = null; this.note = null;
    this.scroll = ScrollHandle.new(); this.index = {}; this.pickerData = null;
    this.ctx = null;
    if (checking()) return;
    cx.timer.every(700, (cx) => this.tick(cx));
    this.resetContext(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "full") this.openFull();
        cx.notify();
      }
    });
  }

  // --- what we look at ---------------------------------------------------------
  followTarget() {
    const f = focused();
    const pane = f?.terminal && f.pane ? panes().find((p) => p.pane === f.pane && p.terminal) : null;
    if (pane) {
      const space = spaces().find((s) => s.id === f.space), tab = space?.tabs.find((x) => x.id === f.tab);
      this.last = { cwd: pane.cwd || f.cwd || space?.folder || null, on: space?.machine ?? null, program: pane.program?.name ?? "Terminal", space: space?.name, tab: tab?.name };
    }
    if (!this.last) {
      const space = spaces().find((s) => s.active);
      if (space?.folder) this.last = { cwd: space.folder, on: space.machine ?? null, program: "Terminal", space: space.name, tab: space.tabs?.find((x) => x.active)?.name };
    }
    return this.last;
  }
  activeTarget() {
    if (this.mode === "full") return { cwd: this.fullRoot ?? this.folder, on: this.machine };
    return this.pin ?? this.followTarget();
  }
  get target() { return this.pin ?? this.last; }
  get on() { return this.activeTarget()?.on ?? null; }
  get repoSlug() { return this.mode === "full" ? this.fullPr?.repo : this.local?.repo; }
  // The full tab never looks at focus: gh runs in its worktree when one is known, else in home with --repo.
  opts() {
    if (this.mode === "full") return { cwd: this.fullRoot ?? (this.machine ? undefined : home()), on: this.machine };
    return { cwd: this.local?.root ?? this.activeTarget()?.cwd ?? undefined, on: this.on };
  }

  togglePin(cx) { this.pin = this.pin ? null : { ...this.followTarget() }; cx.notify(); }

  // --- folds and bases -----------------------------------------------------------
  folded(id, def) { return shared(FOLDS)?.[id] ?? def; }
  toggle(id, def, cx) { setShared(FOLDS, { ...(shared(FOLDS) ?? {}), [id]: !this.folded(id, def) }); cx.notify(); }
  baseKey() { return this.local?.repo && this.local?.branch ? `${this.local.repo}+${this.local.branch}` : null; }
  override() { const k = this.baseKey(); return k ? shared(BASES)?.[k] ?? null : null; }
  toggleCompare(cx) {
    this.cmpOpen = !this.cmpOpen;
    if (this.cmpOpen && !this.compareCache && this.local?.root) {
      const root = this.local.root, on = this.on, repo = this.local.repo;
      cx.spawn(async (cx) => {
        const [prs, branches] = await Promise.all([repo ? openPrs(repo, { cwd: root, on }).catch(() => []) : [], localBranches(root, on)]);
        this.compareCache = { prs, branches }; cx.notify();
      });
    }
    cx.notify();
  }
  compareOptions(m) {
    const opts = [], seen = new Set(), push = (name, note) => { if (name && name !== m.branch && !seen.has(name)) { seen.add(name); opts.push({ name, note }); } };
    if (m.pr) push(m.pr.base, "PR base");
    push(this.local?.defaultName, "origin/HEAD");
    for (const p of this.compareCache?.prs ?? []) push(p.headRefName, `open PR #${p.number}`);
    for (const b of this.compareCache?.branches ?? []) push(b, "local");
    if (!seen.has(m.base)) opts.unshift({ name: m.base, note: "current" });
    return opts;
  }
  setBase(name, cx) {
    const k = this.baseKey(); if (!k) return;
    const all = { ...(shared(BASES) ?? {}) };
    if (name) all[k] = name; else delete all[k];
    setShared(BASES, all); this.cmpOpen = false; this.refreshLocal(cx);
  }

  // --- loading -------------------------------------------------------------------
  tick(cx) {
    const k = key(this);
    if (k !== this.ctx?.key) return this.resetContext(cx);
    if (window()?.visible === false || !this.shown()) return;
    const now = Date.now(), running = this.gh?.checks?.some((c) => c.st === "run");
    if (!this.loadingLocal && (this.ctx.dirty || now - this.localAt > 10000)) this.refreshLocal(cx);
    if (!this.loadingGh && now - this.ghAt > (running ? 15000 : 60000)) this.refreshGh(cx);
  }
  shown() {
    if (this.mode === "full") return true;
    const root = layout(), panel = findNode(root, "panel");
    return Boolean(panel && !panel.hidden && findNode(root, "panel-body")?.active === "branch");
  }
  resetContext(cx) {
    this.ctx = { key: key(this), dirty: false };
    this.local = null; this.gh = null; this.ghErr = null; this.ghAt = 0; this.localAt = 0; this.loadingGh = false; this.loadingLocal = false;
    this.openLogs = new Set(); this.logs = new Map(); this.showPass = false; this.cmpOpen = false; this.compareCache = null; this.note = null; this.fullRoot = null;
    this.refreshAll(cx, true);
    cx.notify();
  }
  refreshAll(cx, force = false) {
    if (this.mode === "full") return this.refreshGh(cx, force);
    this.refreshLocal(cx, () => this.refreshGh(cx, force));
  }
  refreshLocal(cx, then) {
    const ctx = this.ctx, target = this.activeTarget();
    if (!ctx || !target?.cwd) { then?.(); return; }
    if (this.loadingLocal) return;
    this.loadingLocal = true; ctx.dirty = false;
    const prBase = this.gh?.pr && this.gh.pr.head === this.local?.branch ? this.gh.pr.base : this.mode === "full" ? this.gh?.pr?.base : null;
    cx.spawn(async (cx) => {
      try {
        const local = await readLocal(target.cwd, target.on, { override: this.overrideFor(target), prBase });
        if (this.ctx !== ctx) return;
        const first = !this.local || this.local.root !== local.root || this.local.branch !== local.branch;
        this.local = local; this.localAt = Date.now();
        if (first && !local.notRepo) { this.watch(local.root, ctx, cx); if (this.mode === "panel") this.gh = null; }
      } finally {
        if (this.ctx === ctx) { this.loadingLocal = false; cx.notify(); then?.(); }
      }
    });
  }
  overrideFor(target) {
    // Needs repo+branch, which only a first read knows; reuse the last read for the same folder.
    return this.local && this.local.root && this.local.repo && this.local.branch ? shared(BASES)?.[`${this.local.repo}+${this.local.branch}`] ?? null : null;
  }
  watch(root, ctx, cx) {
    if (this.on || ctx.watching === root) return;
    ctx.watching = root;
    cx.spawn(async () => {
      try {
        while (this.ctx === ctx) {
          const paths = await watchFolder(root);
          if (paths.length && this.ctx === ctx) ctx.dirty = true;
        }
      } catch { ctx.watching = null; }
    });
  }
  refreshGh(cx, force = false) {
    const ctx = this.ctx;
    if (!ctx || this.loadingGh) return;
    const l = this.local;
    let target = null;
    if (this.mode === "full") target = this.fullPr;
    else if (!l || l.notRepo || l.detached || l.isDefault || !l.repo) {
      // Nothing to ask GitHub; remember that so the tick doesn't retry every second.
      if (l) { this.gh = null; this.ghErr = null; this.ghAt = Date.now(); cx.notify(); }
      return;
    }
    this.loadingGh = true; cx.notify();
    const opts = this.opts(), branch = l?.branch;
    cx.spawn(async (cx) => {
      try {
        const data = await loadPr(target, opts);
        if (this.ctx !== ctx) return;
        this.gh = data.pr ? data : { pr: null, checks: [], threads: [], reviewers: [] }; this.ghErr = null; this.ghAt = Date.now();
        if (this.mode === "panel") setShared("branch.current", data.pr ? { repo: data.pr.repo, number: data.pr.number, title: data.pr.title, folder: this.local?.root ?? null, machine: this.on } : null);
        if (this.mode === "full" && data.pr && !this.fullRoot && this.folder) {
          this.fullRoot = await findWorktree(this.folder, this.machine, data.pr.head);
          if (this.fullRoot) { this.ctx.key = key(this); this.loadingLocal = false; this.refreshLocal(cx); }
        } else if (data.pr && this.local && data.pr.base !== this.local.base && this.override() == null) this.refreshLocal(cx);
      } catch (e) {
        if (this.ctx !== ctx) return;
        const kind = e instanceof GhError ? e.kind : "error";
        this.ghErr = { kind, text: String(e.message ?? e).slice(0, 160) };
        if (kind === "missing" || kind === "signedout") { this.gh = null; this.ghAt = 0; } else this.ghAt = this.ghAt || 0;
      } finally {
        if (this.ctx === ctx) { this.loadingGh = false; if (branch !== this.local?.branch) this.ghAt = 0; cx.notify(); }
      }
    });
    if (this.mode === "full" && (!this.pickerData || force)) loadPicker(this, cx);
  }

  // --- actions ---------------------------------------------------------------------
  openUrl(url) { exec(window()?.platform === "macos" ? "open" : "xdg-open", [url]).catch(() => {}); }
  copy(text, cx) {
    exec("sh", ["-c", 'printf %s "$1" | pbcopy', "branch-copy", text]).catch(() => {});
    this.copied = true; cx.timer.after(1500, (cx) => { this.copied = false; cx.notify(); }); cx.notify();
  }
  showPanel(id) {
    const root = layout(), panel = findNode(root, "panel");
    if (!panel) return false;
    run("layout.select", { stack: "panel-body", child: id });
    if (panel.hidden) run("layout.show", { id: "panel" });
    return true;
  }
  openChanges() { if (!this.showPanel("changes")) run("app.palette"); }
  openFile(m, path) {
    if (m.uncommittedPaths.has(path)) this.openChanges();
    else if (m.pr) this.openUrl(`${m.pr.url}/files`);
  }
  openFull() {
    const pr = this.gh?.pr;
    if (!pr) { notify({ title: "No pull request", body: "This branch has no PR to open full screen.", level: "info" }); return; }
    run("tab.new", { mod: "daily-branch", name: `#${pr.number} ${pr.title}`.slice(0, 60), props: { view: "full", repo: pr.repo, pr: pr.number, folder: this.local?.root ?? null, machine: this.on } });
  }
  openFullFor(repo, number) { run("tab.new", { mod: "daily-branch", name: `#${number}`, props: { view: "full", repo, pr: number, folder: this.folder, machine: this.machine } }); }
  retarget(repo, number, cx) {
    this.fullPr = { repo, number }; this.pickerQuery = "";
    this.resetContext(cx);
  }
  jump(id, cx) {
    setShared(FOLDS, { ...(shared(FOLDS) ?? {}), [id]: false });
    cx.notify();
    cx.timer.after(60, () => { const i = this.index[id]; if (i != null) this.scroll.scroll_to_item(i); });
  }
  mergeBase(m) {
    const space = spaces().find((s) => s.active);
    run("tab.new", { space: space?.id, folder: m.root, name: `Merge ${m.base}`, argv: ["git", "merge", m.baseRef ?? m.base] });
  }
  toggleLog(c, cx) {
    if (this.openLogs.delete(c.name)) { cx.notify(); return; }
    this.openLogs.add(c.name);
    if (!this.logs.has(c.name)) {
      this.logs.set(c.name, { state: "loading" });
      const ctx = this.ctx;
      cx.spawn(async (cx) => {
        try { const lines = await failedLog(c, this.gh?.pr?.repo, this.opts()); this.logs.set(c.name, { state: "done", lines }); }
        catch (e) { this.logs.set(c.name, { state: "error", text: String(e.message ?? e) }); }
        if (this.ctx === ctx) cx.notify();
      });
    }
    cx.notify();
  }
  async act(name, fn, cx, after) {
    if (this.busy) return;
    this.busy = name; this.note = null; cx.notify();
    cx.spawn(async (cx) => {
      try { await fn(); await after?.(); } catch (e) { this.note = String(e.message ?? e).slice(0, 160); }
      this.busy = null; cx.notify(); this.refreshGh(cx, true);
    });
  }
  rerun(failed, cx) {
    const runs = [...new Set(failed.map((c) => c.run).filter(Boolean))];
    this.logs = new Map(); this.openLogs = new Set();
    this.act("rerun", () => rerunFailed(runs, this.gh?.pr?.repo, this.opts()), cx);
  }
  ready(cx) { this.act("ready", () => markReady(this.gh.pr.number, this.gh.pr.repo, this.opts()), cx); }
  createPr(cx) { this.act("create", () => createPr(this.opts()), cx); }
  checkoutWorktree() {
    const pr = this.gh?.pr;
    if (!pr || !this.folder) return;
    openOverlay({ mod: "daily-worktree", kind: "dialog", frame: "none", width: 564, height: 574, props: { folder: this.folder, machine: this.machine, branch: pr.head } });
  }
  async setupWithAgent(kind, cx) {
    const space = spaces().find((s) => s.active);
    let agent;
    try { agent = (await knownAgents({ on: space?.machine })).find((a) => a.installed); } catch { /* none */ }
    if (!agent) { this.setupNote = "No coding agent found"; cx.notify(); return; }
    const task = "Set up the GitHub CLI on this Mac for Herdr's Branch panel, which runs `gh pr view` and `gh run view`. Install gh if it is missing, using the package manager this Mac already uses, then sign in with `gh auth login`. Done when `gh auth status` succeeds.";
    run("tab.new", { space: space?.id, name: "Set up GitHub", argv: agent.run, task, focus: false });
    this.setupNote = `Started with ${agent.name}`; cx.notify();
  }

  // --- view model --------------------------------------------------------------------
  model() {
    const l = this.local && !this.local.notRepo ? this.local : null, g = this.gh, pr = g?.pr ?? null;
    return {
      pr, checks: g?.checks ?? [], threads: g?.threads ?? [], reviewers: g?.reviewers ?? [], myReview: g?.myReview, stackedOn: g?.stackedOn ?? null,
      root: l?.root ?? null, branch: l ? l.branch : pr?.head, detached: Boolean(l?.detached), head: l?.head, repo: l?.repo ?? pr?.repo, worktree: l?.worktree ?? null,
      isDefault: Boolean(l?.isDefault), base: l?.base ?? pr?.base, baseRef: l?.baseRef, ahead: l?.ahead ?? 0, behind: l?.behind ?? 0,
      files: l && (l.files.length || !pr) ? l.files : pr?.files ?? [],
      commits: l && (l.commits.length || !pr) ? l.commits : pr?.commits ?? [],
      uncommitted: l ? l.uncommitted : null, uncommittedPaths: new Set((l?.uncommitted ?? []).map((f) => f.path)),
      ghReady: !this.ghErr || (this.ghErr.kind !== "missing" && this.ghErr.kind !== "signedout"),
    };
  }

  // --- render --------------------------------------------------------------------------
  render(cx) {
    const content = this.mode === "full" ? renderFull(this, theme(), cx) : this.renderPanel(cx);
    if (this.mode === "full" || !props()?.dailyPanelMotion) return content;
    const reveal = shared("daily.panel-reveal.branch");
    if (reveal !== this.panelReveal) {
      this.panelReveal = reveal;
      this.panelEntering = typeof reveal === "number" && Date.now() - reveal < 500;
      if (this.panelEntering) cx.timer.after(36, (cx) => { if (this.panelReveal !== reveal) return; this.panelEntering = false; cx.notify(); });
    }
    const entering = this.panelEntering;
    return div().size_full().relative().overflow_hidden().child(
      div().id(`daily-panel-reveal-${this.panelReveal ?? "idle"}`).size_full().relative().left(entering ? 8 : 0).opacity(entering ? 0.3 : 1)
        .transition("left", { duration: 190, easing: "ease-out" }).transition("opacity", { duration: 170, easing: "ease-out" }).child(content));
  }

  // Sections in order; `index` remembers each one's child position for Next-step jumps.
  body(t, m, own, columns = null) {
    const items = [], add = (id, el) => { if (el) { this.index[id] = items.length; items.push(el); } };
    const l = this.local;
    if (!m.pr && !m.isDefault && !m.detached) { /* branch without PR */ }
    add("banner", S.ghBanner(this, t));
    if (m.detached) { add("unc", S.uncommittedSection(this, t, m)); add("commits", S.commitsSection(this, t, m, false)); return items; }
    if (m.isDefault) { add("behind", S.behindNote(this, t, m)); add("unc", S.uncommittedSection(this, t, m)); add("commits", S.commitsSection(this, t, m, false)); return items; }
    if (m.pr) {
      add("next", S.nextRow(this, t, m));
      if (m.pr.mine) { add("checks", S.checksSection(this, t, m)); add("threads", S.threadsSection(this, t, m)); add("files", S.filesSection(this, t, m)); add("unc", S.uncommittedSection(this, t, m)); }
      else { add("threads", S.threadsSection(this, t, m)); add("files", S.filesSection(this, t, m)); add("checks", S.checksSection(this, t, m)); }
      add("commits", S.commitsSection(this, t, m, true));
      return items;
    }
    add("files", S.filesSection(this, t, m)); add("unc", S.uncommittedSection(this, t, m)); add("commits", S.commitsSection(this, t, m, !m.ghReady));
    return items;
  }

  renderPanel(cx) {
    const t = theme(), l = this.local;
    const shell = (kids) => v_flex().id("branch").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13).bg(t.background).children(kids);
    if (!this.local && !this.last && !this.target?.cwd) return shell([div().p(12).text_size(12).text_color(t.dim).child("Focus a terminal to see its branch")]);
    if (l?.notRepo) return shell([div().p(12).child(S.followLine(this, t)), div().px(12).py(8).text_size(13).child("Not a git repository"), div().px(12).text_size(11).text_color(t.dim).child(this.activeTarget()?.cwd ?? "")]);
    const m = this.model();
    if (!l) return shell([div().p(12).child(S.followLine(this, t)), div().px(12).text_size(12).text_color(t.dim).child("Loading…")]);
    this.index = {};
    const items = [S.header(this, t, m), ...this.body(t, m)];
    // Header is index 0: shift section indexes by one.
    for (const k of Object.keys(this.index)) this.index[k] += 1;
    return shell([div().flex_1().min_h(0).relative()
      .child(v_flex().id("branch-scroll").absolute().inset_0().overflow_y_scroll().track_scroll(this.scroll).children(items))
      .child(Scrollbar.vertical("branch-scroll").absolute().inset_0())]);
  }
}
