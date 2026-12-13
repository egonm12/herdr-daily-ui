// The Board sources dialog: where one space gets pull requests and issues.
// Every provider shows whether it is ready before you choose it; one that isn't
// shows why, with "Set up with an agent" first and its fields after.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { checking, closeOverlay, exec, knownAgents, panes, props, run, settings, setShared, shared, spaces, theme } from "herdr";
import { SOURCES_KEY, TRACKERS, TRACKER_NAMES, checkProvider, legacyJiraHost, loadLocal, normKey, normRepo, normSite, originRepo, setupFor, spaceSources } from "./providers.js";

const ICONS = "mods/workspace-chrome", OWN = "mods/daily-boards";
const X = `${ICONS}/x.svg`, CHECK = `${ICONS}/check.svg`, BRANCH = `${ICONS}/git-branch.svg`, PLUS = `${ICONS}/plus.svg`;
const TERMINAL = `${ICONS}/terminal.svg`, SPIN = "mods/daily-side/spinner.svg";
const USERS = `${OWN}/users.svg`, BOT = `${OWN}/bot.svg`, COPY = `${OWN}/copy.svg`;
const TRACKER_NOTES = {
  none: "Pull requests only",
  github: "Issues assigned to you in the repositories above",
  jira: "Issues assigned to you in Jira projects",
  linear: "Issues assigned to you in a Linear team",
};
const RECHECK_MS = 4000;

const tint = (c, a) => (/^#[0-9a-f]{6}$/i.test(c ?? "") ? c + a : c);
const copyText = text => exec("sh", ["-c", 'printf %s "$1" | pbcopy', "boards-copy", text]).catch(() => {});

export class SourcesDialog {
  constructor(view, cx) {
    this.view = view;
    this.spaceId = props()?.space;
    const src = spaceSources(this.spaceId);
    this.draft = { ...src, repos: [...src.repos], jira: [...src.jira] };
    this.shown = null;       // provider whose command is shown
    this.ready = { github: { state: "checking" }, jira: { state: "checking" }, linear: { state: "checking" } };
    this.errors = {};
    this.started = {};       // provider -> agent tab name, once started
    this.copied = null;
    this.origin = undefined; // undefined while looking, null when the space has no GitHub remote
    this.repoInput = InputState.new({ placeholder: "owner/repo, or owner for all its repos" });
    this.siteInput = InputState.new({ placeholder: "company.atlassian.net", value: src.jiraSite });
    this.keyInput = InputState.new({ placeholder: "Project key, such as HSC" });
    this.teamInput = InputState.new({ placeholder: "Team key, such as ENG", value: src.linearTeam });
    this.repoInput.on("submit", (_e, cx) => this.addRepo(cx));
    this.keyInput.on("submit", (_e, cx) => this.addKey(cx));
    this.siteInput.on("change", (_e, cx) => {
      const stamp = this.siteStamp = (this.siteStamp ?? 0) + 1;
      cx.timer.after(700, cx => { if (this.siteStamp === stamp) this.check(cx, ["jira"]); });
    });
    if (checking()) return;
    cx.spawn(async cx => {
      await loadLocal();
      // A space saved before sites were per space uses the site from local.json.
      if (this.draft.tracker === "jira" && !this.siteInput.value().trim() && legacyJiraHost()) this.siteInput.set_value(legacyJiraHost());
      this.check(cx, ["github", "jira", "linear"]);
    });
    this.findOrigin(cx);
    // While something isn't ready, look again now and then: an agent may be fixing it.
    cx.timer.every(RECHECK_MS, cx => {
      const waiting = ["github", this.draft.tracker].filter(p => p !== "none" && this.ready[p]?.state === "missing");
      if (waiting.length) this.check(cx, [...new Set(waiting)], { quiet: true });
    });
  }

  space() { return spaces().find(s => s.id === this.spaceId); }

  findOrigin(cx) {
    const space = this.space();
    if (!space) { this.origin = null; return; }
    const tabs = new Set(space.tabs.map(t => t.id));
    const cwd = panes().find(p => tabs.has(p.tab) && p.terminal && p.cwd)?.cwd || space.folder;
    cx.spawn(async cx => { this.origin = await originRepo(space, cwd); cx.notify(); });
  }

  check(cx, providers, { quiet = false } = {}) {
    for (const provider of providers) {
      const previous = this.ready[provider];
      if (previous?.busy) continue;
      this.ready[provider] = { ...previous, busy: true, state: quiet ? previous.state : "checking" };
      const site = normSite(this.siteInput.value());
      cx.spawn(async cx => {
        const result = await checkProvider(provider, { jiraSite: site });
        const was = this.ready[provider]?.state;
        this.ready[provider] = { ...result, fresh: was === "missing" && result.state === "ready" };
        // No site typed yet: use the one the jira CLI is set up for.
        if (provider === "jira" && result.site && !this.siteInput.value().trim()) this.siteInput.set_value(result.site);
        cx.notify();
      });
    }
    cx.notify();
  }

  addRepo(cx) {
    const text = this.repoInput.value().trim();
    if (!text) return;
    const repo = normRepo(text);
    if (!repo) { this.errors.repo = "Use owner/repo for one repository, or owner for all of its repositories."; cx.notify(); return; }
    if (!this.draft.repos.some(r => r.toLowerCase() === repo.toLowerCase()) && repo.toLowerCase() !== this.origin?.toLowerCase()) this.draft.repos.push(repo);
    this.repoInput.set_value("");
    delete this.errors.repo;
    cx.notify();
  }

  addKey(cx) {
    const text = this.keyInput.value().trim();
    if (!text) return;
    const key = normKey(text);
    if (!key) { this.errors.jira = "A project key is letters and digits, such as HSC."; cx.notify(); return; }
    if (!this.draft.jira.includes(key)) this.draft.jira.push(key);
    this.keyInput.set_value("");
    delete this.errors.jira;
    cx.notify();
  }

  async startAgent(provider, cx) {
    const space = this.space();
    const setup = setupFor(provider, { jiraSite: normSite(this.siteInput.value()), jira: this.draft.jira, linearTeam: normKey(this.teamInput.value()) });
    if (!space || !setup) return;
    let agent;
    try { agent = (await knownAgents({ on: space.machine })).find(a => a.installed); } catch {}
    if (!agent) {
      this.started[provider] = { error: "No coding agent found on this machine. Use the command instead." };
      this.shown = provider;
      cx.notify();
      return;
    }
    run("tab.new", { space: space.id, name: setup.title, argv: agent.run, task: setup.task, focus: false });
    this.started[provider] = { tab: setup.title, agent: agent.name };
    cx.notify();
  }

  save(cx) {
    this.addRepo(cx);
    if (this.draft.tracker === "jira") this.addKey(cx);
    const site = normSite(this.siteInput.value()), team = normKey(this.teamInput.value());
    const errors = {};
    if (this.draft.tracker === "jira") {
      if (!site) errors.site = "Enter your Jira site, such as company.atlassian.net.";
      if (!this.draft.jira.length) errors.jira = "Add at least one project key, such as HSC.";
    }
    if (this.draft.tracker === "linear" && !team) errors.team = "Enter the team key, the prefix of its issues (ENG in ENG-142).";
    if (this.draft.tracker === "github" && !this.draft.repos.length && !(this.draft.remote && this.origin))
      errors.tracker = "GitHub Issues needs a repository under Pull requests.";
    if (this.errors.repo) errors.repo = this.errors.repo;
    this.errors = errors;
    if (Object.keys(errors).length) { cx.notify(); return; }
    if (!spaces().some(s => s.id === this.spaceId)) { this.errors.form = "This space is no longer open."; cx.notify(); return; }
    const all = { ...(shared(SOURCES_KEY) ?? {}) };
    all[this.spaceId] = { v: 2, remote: this.draft.remote, repos: this.draft.repos, tracker: this.draft.tracker,
      jiraSite: site, jira: this.draft.jira, linearTeam: team };
    setShared(SOURCES_KEY, all);
    const legacy = shared("boards.jira-projects");
    if (legacy && Object.prototype.hasOwnProperty.call(legacy, this.spaceId)) {
      const next = { ...legacy }; delete next[this.spaceId]; setShared("boards.jira-projects", next);
    }
    this.close();
  }

  close() {
    for (const input of [this.repoInput, this.siteInput, this.keyInput, this.teamInput]) input.release();
    closeOverlay(props().overlay);
  }

  // Parts -----------------------------------------------------------------

  button(t, id, label, onClick, { primary = false, icon, small = false } = {}) {
    return h_flex().id(id).h(small ? 26 : 30).px(small ? 8 : 12).gap(6).flex_none().items_center().justify_center().rounded(6)
      .cursor_pointer().text_size(small ? 11 : 12).font_medium()
      .when(primary, e => e.bg(t.solid).text_color(t.solid_foreground).hover(s => s.opacity(0.9)))
      .when(!primary, e => e.border_1().border_color(t.input).bg(t.surface).text_color(t.foreground).hover(s => s.bg(t.hover)))
      .on_click(onClick)
      .when(Boolean(icon), e => e.child(svg(icon).size(small ? 12 : 13).flex_none().text_color(primary ? t.solid_foreground : t.muted)))
      .child(label);
  }

  // Ready: a check. Not set up: an outlined tag that names the reason. Checking: the spinner.
  readiness(t, provider, { long = false } = {}) {
    const r = this.ready[provider] ?? {};
    const base = () => h_flex().flex_none().items_center().gap(4).h(20).text_size(11).font_medium();
    if (r.state === "checking") return base().text_color(t.dim).child(svg(SPIN).size(12).text_color(t.dim).spin(1000)).child("Checking");
    if (r.state === "ready") return base().text_color(t.done).child(svg(CHECK).size(13).text_color(t.done)).child(r.fresh ? "Ready now" : "Ready");
    return base().max_w(long ? 300 : 200).px(8).rounded_full().border_1().border_color(t.input).text_color(t.muted)
      .tooltip(r.text || "Not set up").child(div().min_w(0).truncate().child(long ? (r.text || "Not set up") : "Not set up"));
  }

  // Under a provider that isn't ready: why, then the agent, then the command.
  setupBlock(t, provider, cx) {
    const r = this.ready[provider] ?? {};
    if (r.state !== "missing") return null;
    const setup = setupFor(provider, { jiraSite: normSite(this.siteInput.value()), jira: this.draft.jira, linearTeam: normKey(this.teamInput.value()) });
    const started = this.started[provider];
    const shown = this.shown === provider;
    const copied = this.copied === provider;
    return v_flex().gap(8).p(10).rounded(8).bg(tint(t.working, "0f")).border_1().border_color(tint(t.working, "33"))
      .child(h_flex().gap(8).items_center()
        .child(div().size(6).flex_none().rounded_full().bg(t.working))
        .child(div().flex_1().min_w(0).text_size(12).text_color(t.foreground).child(r.text || "Not set up")))
      .child(h_flex().gap(8).flex_wrap()
        .child(this.button(t, `src-agent-${provider}`, started?.tab ? "Start another agent" : "Set up with an agent",
          (_e, cx) => { cx.spawn(async cx => this.startAgent(provider, cx)); }, { primary: !started?.tab, icon: BOT, small: true }))
        .child(this.button(t, `src-cmd-${provider}`, shown ? "Hide command" : "Show command",
          (_e, cx) => { this.shown = shown ? null : provider; cx.notify(); }, { icon: TERMINAL, small: true })))
      .when(Boolean(started?.tab), e => e.child(h_flex().gap(6).items_center().text_size(11).text_color(t.muted)
        .child(svg(SPIN).size(11).text_color(t.working).spin(1000))
        .child(div().min_w(0).child(`${started.agent} is working in the tab "${started.tab}". This turns ready by itself when it's done.`))))
      .when(Boolean(started?.error), e => e.child(div().text_size(11).text_color(t.blocked).child(started.error)))
      .when(shown && Boolean(setup), e => e.child(v_flex().gap(6)
        .child(div().p(8).rounded(6).bg(t.background).border_1().border_color(t.border)
          .font_family(typeof settings().font === "string" ? settings().font : "JetBrains Mono").text_size(11).text_color(t.foreground).child(setup.command))
        .child(h_flex().gap(8).items_center()
          .child(this.button(t, `src-copy-${provider}`, copied ? "Copied" : "Copy", (_e, cx) => {
            copyText(setup.command.replace(/\s+# .*$/gm, ""));
            this.copied = provider; cx.notify();
            cx.timer.after(1400, cx => { if (this.copied === provider) { this.copied = null; cx.notify(); } });
          }, { icon: copied ? CHECK : COPY, small: true }))
          .child(div().id(`src-recheck-${provider}`).text_size(11).font_medium().text_color(t.accent).cursor_pointer()
            .hover(s => s.opacity(0.75)).on_click((_e, cx) => this.check(cx, [provider])).child("Check again")))));
  }

  field(t, id, label, input, error, hint) {
    return v_flex().gap(4)
      .child(div().text_size(11).font_medium().text_color(t.muted).child(label))
      .child(div().id(id).h(30).px(8).rounded(6).border_1().border_color(error ? t.blocked : t.input).bg(t.background)
        .child(Input.new(input).h_full().text_size(12)))
      .child(this.note(t, error, hint));
  }

  note(t, error, hint) {
    if (error) return h_flex().gap(6).items_center().text_size(11).text_color(t.foreground)
      .child(div().size(6).flex_none().rounded_full().bg(t.blocked)).child(div().min_w(0).child(error));
    return hint ? div().text_size(11).text_color(t.dim).child(hint) : div();
  }

  chip(t, id, icon, label, suffix, onRemove) {
    return h_flex().id(id).h(24).pl(8).pr(onRemove ? 4 : 8).gap(6).flex_none().items_center().rounded_full()
      .bg(t.hover).text_size(12).text_color(t.foreground).tooltip(suffix ? `${label} · ${suffix}` : label)
      .child(svg(icon).size(12).flex_none().text_color(t.muted))
      .child(div().child(label))
      .when(Boolean(suffix), e => e.child(div().text_color(t.dim).child(suffix)))
      .when(Boolean(onRemove), e => e.child(div().id(`${id}-x`).size(18).flex().items_center().justify_center().rounded_full()
        .cursor_pointer().hover(s => s.bg(t.hover)).tooltip("Remove").on_click(onRemove)
        .child(svg(X).size(11).text_color(t.muted))));
  }

  chipBox(t, id, chips, input, onAdd, error) {
    return div().id(id).flex().flex_wrap().items_center().gap(6).p(6).min_h(40).rounded(8).border_1()
      .border_color(error ? t.blocked : t.input).bg(t.background)
      .children(chips)
      .child(h_flex().flex_1().min_w(150).h(26).gap(6).items_center()
        .child(div().flex_1().min_w(0).h_full().child(Input.new(input).h_full().text_size(12)))
        .child(this.button(t, `${id}-add`, "Add", onAdd, { icon: PLUS, small: true })));
  }

  section(t, title, right, body) {
    return v_flex().gap(10)
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().text_size(13).font_semibold().text_color(t.foreground).child(title))
        .when(Boolean(right), e => e.child(right)))
      .children(body.filter(Boolean));
  }

  pullRequests(t, cx) {
    const d = this.draft;
    const remoteChip = this.origin === undefined
      ? h_flex().h(24).px(8).gap(6).items_center().text_size(12).text_color(t.dim).child(svg(SPIN).size(12).text_color(t.dim).spin(1000)).child("Reading git remote")
      : this.origin
        ? (d.remote
          ? this.chip(t, "src-remote", BRANCH, this.origin, "from git remote", (_e, cx) => { d.remote = false; cx.notify(); })
          : div().id("src-remote-off").h(24).px(8).flex().items_center().rounded_full().border_1().border_color(t.border)
            .text_size(12).text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { d.remote = true; cx.notify(); }).child(`Use ${this.origin} from git remote`))
        : div().h(24).px(8).flex().items_center().text_size(12).text_color(t.dim).child("No GitHub remote in this space");
    const chips = [remoteChip, ...d.repos.map((repo, i) => {
      const org = !repo.includes("/");
      return this.chip(t, `src-repo-${i}`, org ? USERS : BRANCH, org ? `all repos in ${repo}` : repo, null,
        (_e, cx) => { d.repos.splice(i, 1); cx.notify(); });
    })];
    return this.section(t, "Pull requests", this.readiness(t, "github"), [
      this.setupBlock(t, "github", cx),
      this.chipBox(t, "src-repos", chips, this.repoInput, (_e, cx) => this.addRepo(cx), this.errors.repo),
      this.note(t, this.errors.repo, "owner/repo adds one repository. owner adds every repository of that account."),
    ]);
  }

  trackerRow(t, tracker, cx) {
    const on = this.draft.tracker === tracker;
    const radio = div().size(16).flex_none().rounded_full().border_1().flex().items_center().justify_center()
      .border_color(on ? t.accent : t.input).bg(t.background)
      .when(on, e => e.child(div().size(8).rounded_full().bg(t.accent)));
    const status = tracker === "none" ? null : tracker === "github" ? this.readiness(t, "github") : this.readiness(t, tracker);
    const header = h_flex().id(`src-tracker-${tracker}`).min_h(48).px(12).py(8).gap(10).items_center().cursor_pointer()
      .when(!on, e => e.hover(s => s.bg(t.hover)))
      .on_click((_e, cx) => { this.draft.tracker = tracker; delete this.errors.tracker; cx.notify(); })
      .child(radio)
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().text_size(12).font_medium().text_color(t.foreground).child(TRACKER_NAMES[tracker]))
        .child(div().text_size(11).text_color(t.dim).truncate().child(TRACKER_NOTES[tracker])))
      .when(Boolean(status), e => e.child(status));
    const body = on ? this.trackerBody(t, tracker, cx) : null;
    return v_flex().when(on, e => e.bg(tint(t.accent, "0a"))).child(header)
      .when(Boolean(body), e => e.child(v_flex().px(12).pb(12).pl(38).gap(10).children(body)));
  }

  trackerBody(t, tracker, cx) {
    if (tracker === "none") return null;
    if (tracker === "github") return [
      this.ready.github.state === "missing" ? div().text_size(11).text_color(t.muted).child("Set up GitHub under Pull requests above.") : null,
      this.note(t, this.errors.tracker, "Uses the repositories under Pull requests."),
    ].filter(Boolean);
    if (tracker === "jira") return [
      this.setupBlock(t, "jira", cx),
      this.field(t, "src-site", "Jira site", this.siteInput, this.errors.site, null),
      v_flex().gap(4)
        .child(div().text_size(11).font_medium().text_color(t.muted).child("Project keys"))
        .child(this.chipBox(t, "src-keys", this.draft.jira.map((key, i) => this.chip(t, `src-key-${i}`, BRANCH, key, null,
          (_e, cx) => { this.draft.jira.splice(i, 1); cx.notify(); })), this.keyInput, (_e, cx) => this.addKey(cx), this.errors.jira))
        .child(this.note(t, this.errors.jira, "The prefix of the project's issues: HSC in HSC-412.")),
    ].filter(Boolean);
    return [
      this.setupBlock(t, "linear", cx),
      this.field(t, "src-team", "Team key", this.teamInput, this.errors.team, "The prefix of the team's issues: ENG in ENG-142."),
    ].filter(Boolean);
  }

  render(cx) {
    const t = theme();
    const space = this.space();
    const pending = Object.keys(this.errors).filter(k => this.errors[k]).length;
    const notReady = this.draft.tracker !== "none" && this.draft.tracker !== "github" && this.ready[this.draft.tracker]?.state === "missing";
    return v_flex().id("board-sources").size_full().rounded(12).bg(t.popover).border_1().border_color(t.border).text_color(t.foreground)
      .child(h_flex().flex_none().pl(18).pr(10).pt(14).pb(12).gap(8).items_start()
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().text_size(15).font_semibold().child("Board sources"))
          .child(div().truncate().text_size(12).text_color(t.muted)
            .child(space ? `Where ${space.name} gets pull requests and issues.` : "This space is no longer open.")))
        .child(div().id("src-close").size(28).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
          .hover(s => s.bg(t.hover)).tooltip("Close").on_click(() => this.close())
          .child(svg(X).size(14).text_color(t.muted))))
      .child(v_flex().id("src-body").flex_1().min_h(0).overflow_y_scrollbar().px(18).pb(16).gap(20)
        .child(this.pullRequests(t, cx))
        .child(this.section(t, "Issues", div().text_size(11).text_color(t.dim).child("One tracker per space"), [
          v_flex().rounded(8).border_1().border_color(t.border).overflow_hidden()
            .children(TRACKERS.map((tracker, i) => (i ? v_flex().border_t_1().border_color(t.border) : v_flex())
              .child(this.trackerRow(t, tracker, cx)))),
        ])))
      .child(h_flex().flex_none().h(56).px(18).gap(10).items_center().border_t_1().border_color(t.border)
        .child(div().flex_1().min_w(0).text_size(11).text_color(pending ? t.foreground : t.dim)
          .child(this.errors.form ?? (pending ? `Fix ${pending === 1 ? "the field" : `${pending} fields`} marked above to save.`
            : notReady ? `${TRACKER_NAMES[this.draft.tracker]} isn't set up yet. Boards shows why until it is.` : "")))
        .child(this.button(t, "src-cancel", "Cancel", () => this.close()))
        .child(this.button(t, "src-save", "Save", (_e, cx) => this.save(cx), { primary: true })));
  }
}
