// Boards: open PRs and assigned issues for the shown space. Board settings open
// from the gear (props.view "settings"), board sources from the space (props.view "sources").
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, exec, openOverlay, panes, props, setShared, shared, spaces, theme, window } from "herdr";
import { activeProfile, profileOf, profileSettings } from "./profile.js";
import { rowLook, tint } from "./status.js";
import { color as spaceColor } from "./space-mark.js";
import { TRACKER_NAMES, errorText, isSetupError, issues, loadLocal, originRepo, pullRequests, spaceSources, unique } from "./providers.js";
import { SourcesDialog } from "./sources-view.js";

export const openSources = spaceId => openOverlay({ mod: "daily-boards", kind: "dialog", frame: "none",
  width: 500, height: 580, props: { view: "sources", space: spaceId } });

function currentScope() {
  const profile = activeProfile();
  const space = spaces().find(s => s.active && profileOf(s) === profile);
  const src = spaceSources(space?.id);
  const tabs = src.remote && space ? new Set(space.tabs.map(tab => tab.id)) : null;
  const cwd = tabs && (panes().find(p => tabs.has(p.tab) && p.terminal && p.cwd)?.cwd || space.folder);
  const key = JSON.stringify([profile, space?.id ?? null, src, tabs ? [space.machine, cwd] : null]);
  return { profile, name: profileSettings(profile).name, space, cwd, src, key };
}

const age = (iso) => {
  const h = Math.max(0, (Date.now() - Date.parse(iso)) / 36e5);
  return h < 1 ? "now" : h < 24 ? `${Math.floor(h)}h` : `${Math.floor(h / 24)}d`;
};

// Settings live in shared("boards.settings") and apply to every profile and space.
const DEFAULTS = {
  sections: { needs: true, jira: true, waiting: true },
  details: { repo: true, age: true, draft: true },
  staleDays: 30, refreshMin: 5, density: "comfortable", spaceColor: "none",
};
const CHOICES = {
  staleDays: [7, 14, 30, 90, 0], // 0: keep all
  refreshMin: [2, 5, 15, 0],     // 0: manual
  density: ["comfortable", "compact"],
  spaceColor: ["none", "accents", "wash"],
};
export function boardSettings() {
  const raw = shared("boards.settings");
  const s = raw && typeof raw === "object" ? raw : {};
  const pick = key => CHOICES[key].includes(s[key]) ? s[key] : DEFAULTS[key];
  const flags = key => Object.fromEntries(Object.entries(DEFAULTS[key])
    .map(([name, on]) => [name, typeof s[key]?.[name] === "boolean" ? s[key][name] : on]));
  return { sections: flags("sections"), details: flags("details"), staleDays: pick("staleDays"),
    refreshMin: pick("refreshMin"), density: pick("density"), spaceColor: pick("spaceColor") };
}
const updateSettings = patch => setShared("boards.settings", { ...boardSettings(), ...patch });

const ICONS = "mods/workspace-chrome";
const LAYERS = `${ICONS}/layers.svg`, GEAR = `${ICONS}/settings.svg`, CHECK = `${ICONS}/check.svg`, X = `${ICONS}/x.svg`;
const DOWN = `${ICONS}/chevron-down.svg`, RIGHT = `${ICONS}/chevron-right.svg`, PLUS = `${ICONS}/plus.svg`, PEN = `${ICONS}/square-pen.svg`;
const REFRESH = "mods/daily-boards/refresh.svg", COPY = "mods/daily-boards/copy.svg";

export default class Boards extends View {
  init(_props, cx) {
    this.results = new Map();
    this.filter = "all";
    this.hovered = null;
    this.copied = null;
    if (props()?.view === "sources") { this.sources = new SourcesDialog(this, cx); return; }
    if (checking() || props()?.view === "settings") return;
    cx.spawn(async cx => { await loadLocal(); this.refresh(cx); });
    // Check once a minute whether the chosen interval has passed.
    cx.timer.every(60 * 1000, cx => {
      const every = boardSettings().refreshMin * 60000;
      if (!every || window()?.visible === false) return;
      const scope = currentScope(), d = this.results.get(scope.key);
      if (!d?.at || Date.now() - d.at >= every) this.refresh(cx, scope);
    });
  }

  refresh(cx, scope = currentScope()) {
    if (this.results.get(scope.key)?.loading) return;
    const result = { ...this.results.get(scope.key), loading: true };
    this.results.delete(scope.key);
    this.results.set(scope.key, result);
    if (this.results.size > 24) this.results.delete(this.results.keys().next().value);
    cx.notify();
    cx.spawn(async cx => {
      const { src } = scope;
      const origin = src.remote ? await originRepo(scope.space, scope.cwd) : null;
      const sources = unique([...(origin ? [origin] : []), ...src.repos], s => s.toLowerCase());
      const [prs, found] = await Promise.all([
        sources.length ? pullRequests(sources).catch(reason => ({ prError: errorText(reason) }))
          : Promise.resolve({ prError: null }),
        issues(src, sources),
      ]);
      if (this.results.get(scope.key) !== result) return;
      Object.assign(result, { mine: [], changes: [], approved: [], reviews: [] }, prs, found);
      result.sources = sources;
      result.noOrigin = src.remote && !origin;
      result.loading = false;
      result.at = Date.now();
      if (currentScope().key === scope.key) cx.notify();
    });
  }

  open(url) { exec("open", [url]); }

  copy(id, text, cx) {
    exec("sh", ["-c", 'printf %s "$1" | pbcopy', "boards-copy", text]).catch(() => {});
    this.copied = id;
    cx.notify();
    cx.timer.after(1400, cx => { if (this.copied === id) { this.copied = null; cx.notify(); } });
  }

  // Controls ---------------------------------------------------------------

  iconButton(t, id, icon, tip, onClick, { spin = false, color } = {}) {
    const glyph = svg(icon).size(14).flex_none().text_color(color ?? t.muted);
    return div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
      .hover(s => s.bg(t.hover)).tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(onClick)
      .child(spin ? glyph.spin(1000) : glyph);
  }

  button(t, id, label, onClick, { primary = false, icon } = {}) {
    return h_flex().id(id).h(28).px(10).gap(6).flex_none().items_center().rounded(6).cursor_pointer()
      .text_size(12).font_medium()
      .when(primary, e => e.bg(t.solid).text_color(t.solid_foreground).hover(s => s.opacity(0.9)))
      .when(!primary, e => e.border_1().border_color(t.input).text_color(t.foreground).hover(s => s.bg(t.hover)))
      .on_click(onClick)
      .when(Boolean(icon), e => e.child(svg(icon).size(13).flex_none().text_color(primary ? t.solid_foreground : t.muted)))
      .child(label);
  }

  filterTabs(t) {
    const tab = (id, label) => {
      const on = this.filter === id;
      return div().id(`boards-filter-${id}`).h(22).px(8).flex().items_center().rounded(6).text_size(11).cursor_pointer()
        .text_color(on ? t.foreground : t.muted).when(on, e => e.bg(t.surface).font_medium())
        .when(!on, e => e.hover(s => s.text_color(t.foreground)))
        .on_click((_e, cx) => { this.filter = id; cx.notify(); }).child(label);
    };
    return h_flex().p(2).gap(2).flex_none().rounded(8).bg(t.hover)
      .child(tab("all", "All")).child(tab("prs", "PRs")).child(tab("jira", "Jira"));
  }

  // Status language: changes requested is the only filled chip.
  chip(t, kind, label, compact) {
    const base = () => h_flex().flex_none().items_center().gap(4).h(20).text_size(11).font_medium();
    if (kind === "changes") return base().px(compact ? 6 : 8).rounded_full().bg(t.blocked).text_color(t.background)
      .child(div().size(6).flex_none().rounded_full().bg(t.background)).child(compact ? "Changes" : label);
    if (kind === "review") return base().px(compact ? 6 : 8).rounded_full().border_1().border_color(tint(t.accent, "66"))
      .text_color(t.accent).child(label);
    if (kind === "approved") return base().text_color(t.done)
      .child(svg(CHECK).size(13).flex_none().text_color(t.done)).when(!compact, e => e.child(label));
    if (kind === "status") return base().max_w(compact ? 84 : 140).px(8).rounded_full().border_1().border_color(t.border)
      .text_color(t.muted).child(div().min_w(0).truncate().child(label));
    if (kind === "draft") return base().text_color(t.dim).child(label);
    return null;
  }

  // One row per PR or issue: title first, the meta line under it.
  item(t, s, { id, title, url, meta, age, chip, urgent }) {
    const compact = s.density === "compact";
    const showCopy = this.hovered === id || this.copied === id;
    const copied = this.copied === id;
    const copy = div().id(`${id}-copy`).size(22).flex_none().flex().items_center().justify_center().rounded(4)
      .when(showCopy, e => e.cursor_pointer().hover(st => st.bg(t.hover)))
      .opacity(showCopy ? 1 : 0).transition("opacity", { duration: 140, easing: "ease-out" })
      .tooltip(copied ? "Copied" : "Copy link")
      .on_mouse_down("left", (_e, cx) => { if (showCopy) cx.stop_propagation(); })
      .on_click((_e, cx) => { if (showCopy) this.copy(id, url, cx); })
      .child(svg(copied ? CHECK : COPY).size(12).flex_none().text_color(copied ? t.done : t.muted));
    const ageText = s.details.age && age ? age : null;
    const metaText = [meta, ageText].filter(Boolean).join(" · ");
    const row = (compact ? h_flex().h(32).gap(8).items_center() : v_flex().py(8).gap(4))
      .id(id).mx(6).px(10).rounded(8).cursor_pointer()
      .on_hover((hovered, cx) => {
        if (hovered) this.hovered = id;
        else if (this.hovered === id) this.hovered = null;
        cx.notify();
      })
      .on_click(() => this.open(url));
    const look = urgent ? rowLook(row, t, { blocked: true }) : row.hover(st => st.bg(t.hover));
    if (compact) {
      return look.tooltip([title, metaText].filter(Boolean).join("\n"))
        .when(Boolean(chip), e => e.child(chip))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(title))
        .when(Boolean(ageText), e => e.child(div().flex_none().text_size(11).text_color(t.dim).child(ageText)))
        .child(copy);
    }
    return look
      .child(div().text_size(13).font_medium().text_color(t.foreground).child(title))
      .child(h_flex().h(22).gap(6).items_center()
        .when(Boolean(chip), e => e.child(chip))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(metaText))
        .child(copy));
  }

  prItem(t, s, pr, kind, label, urgent = false) {
    const meta = s.details.repo ? `${pr.repository.name} #${pr.number}` : "";
    const compact = s.density === "compact";
    const showChip = kind === "draft" ? s.details.draft && pr.isDraft : Boolean(kind);
    return this.item(t, s, { id: `pr-${pr.url}`, title: pr.title, url: pr.url, meta, urgent,
      age: age(pr.updatedAt ?? pr.createdAt), chip: showChip ? this.chip(t, kind, label, compact) : null });
  }

  section(t, key, title, count, rows, { empty, error, spaceId, urgent = false, action, hue, density = "comfortable" } = {}) {
    const folded = (shared("boards.folds") ?? {})[key] === true;
    const toggle = () => setShared("boards.folds", { ...(shared("boards.folds") ?? {}), [key]: !folded });
    const pill = urgent && count > 0
      ? h_flex().h(18).min_w(18).px(6).justify_center().items_center().rounded_full().bg(t.blocked)
        .text_size(11).font_semibold().text_color(t.background).child(String(count))
      : div().text_size(11).font_medium().text_color(hue ?? t.dim).child(String(count));
    const header = h_flex().id(`boards-section-${key}`).h(30).mx(6).px(6).gap(6).items_center().rounded(6).cursor_pointer()
      .hover(st => st.bg(t.hover)).on_click(toggle)
      .child(svg(folded ? RIGHT : DOWN).size(12).flex_none().text_color(t.dim))
      .child(div().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(title))
      .child(pill)
      .child(div().flex_1())
      .when(Boolean(action), e => e.child(action));
    const body = [];
    if (error) body.push(this.errorLine(t, error, spaceId));
    if (rows.length) body.push(...rows);
    else if (empty && !error) body.push(div().mx(6).px(26).py(6).text_size(12).text_color(t.dim).child(empty));
    return v_flex().gap(2).pt(10).child(header).child(
      v_flex().id(`boards-section-body-${key}`).w_full().overflow_hidden().when(folded, e => e.h(0)).opacity(folded ? 0 : 1)
        .transition("height", { duration: 220, easing: "ease-out" }).transition("opacity", { duration: 220, easing: "ease-out" })
        .children(body));
  }

  // A setup problem opens Board sources; anything else is retried.
  errorLine(t, text, spaceId) {
    const setup = isSetupError(text) && Boolean(spaceId);
    return h_flex().mx(6).px(10).py(6).gap(8).items_center().rounded(6).bg(tint(t.blocked, "10"))
      .child(div().size(6).flex_none().rounded_full().bg(t.blocked))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.foreground).tooltip(text).child(text))
      .child(div().id(`boards-fix-${text.length}-${text.slice(0, 12)}`).flex_none().text_size(11).font_medium().text_color(t.accent)
        .cursor_pointer().hover(st => st.opacity(0.75))
        .on_click((_e, cx) => setup ? openSources(spaceId) : this.refresh(cx)).child(setup ? "Set up" : "Retry"));
  }

  note(t, text, color) {
    return div().mx(6).px(10).py(6).text_size(11).text_color(color ?? t.dim).child(text);
  }

  emptyState(t, scope) {
    if (!scope.space) return v_flex().px(18).pt(28).gap(8)
      .child(div().text_size(13).font_semibold().text_color(t.foreground).child("No space open"))
      .child(div().text_size(12).text_color(t.muted).child("Open a space to see the pull requests and issues that belong to it."));
    return v_flex().px(18).pt(28).gap(10)
      .child(svg(LAYERS).size(20).text_color(t.dim))
      .child(div().text_size(13).font_semibold().text_color(t.foreground).child("Nothing linked to this space yet"))
      .child(div().text_size(12).text_color(t.muted)
        .child("Boards lists the pull requests that need you, the issues assigned to you and the PRs you are waiting on. Pick the repositories and issue tracker for this space."))
      .child(h_flex().pt(4).gap(8)
        .child(this.button(t, "boards-choose-sources", "Choose sources", () => openSources(scope.space.id), { primary: true })));
  }

  render(cx) {
    if (props()?.view === "sources") return this.sources.render(cx);
    if (props()?.view === "settings") return this.renderSettings();
    const content = this.renderPanel(cx);
    if (!props()?.dailyPanelMotion) return content;

    const reveal = shared("daily.panel-reveal.boards");
    if (reveal !== this.panelReveal) {
      this.panelReveal = reveal;
      this.panelEntering = typeof reveal === "number" && Date.now() - reveal < 500;
      if (this.panelEntering) cx.timer.after(36, cx => {
        if (this.panelReveal !== reveal) return;
        this.panelEntering = false;
        cx.notify();
      });
    }
    const entering = this.panelEntering;
    return div().size_full().relative().overflow_hidden().child(
      div().id(`daily-panel-reveal-${this.panelReveal ?? "idle"}`).size_full().relative()
        .left(entering ? 8 : 0).opacity(entering ? 0.3 : 1)
        .transition("left", { duration: 190, easing: "ease-out" })
        .transition("opacity", { duration: 170, easing: "ease-out" })
        .child(content),
    );
  }

  renderPanel(cx) {
    const t = theme(), s = boardSettings();
    const scope = currentScope(), scopeKey = scope.key, src = scope.src;
    const d = this.results.get(scopeKey) ?? {};
    if (this.scopeKey !== scopeKey) {
      this.scopeKey = scopeKey;
      this.filter = "all";
      const every = s.refreshMin * 60000;
      if (!checking() && (!d.at || (every && Date.now() - d.at >= every))) {
        cx.timer.after(1, cx => { if (currentScope().key === scopeKey) this.refresh(cx, scope); });
      }
    }
    const list = id => d[id] ?? [];
    const byAge = (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt);
    const fresh = p => !s.staleDays || Date.now() - Date.parse(p.updatedAt ?? p.createdAt) < s.staleDays * 864e5;
    const allPrs = [...list("changes"), ...list("approved"), ...list("reviews"), ...list("mine")];
    const stale = new Set(allPrs.filter(p => !fresh(p)).map(p => p.url)).size;
    const changes = list("changes").filter(fresh).sort(byAge);
    const changesUrls = new Set(changes.map(pr => pr.url));
    const approved = list("approved").filter(pr => fresh(pr) && !changesUrls.has(pr.url)).sort(byAge);
    const acted = new Set([...changes, ...approved].map(pr => pr.url));
    const reviews = list("reviews").filter(pr => fresh(pr) && !acted.has(pr.url)).sort(byAge);
    const needsUrls = new Set([...acted, ...reviews.map(pr => pr.url)]);
    const waiting = list("mine").filter(pr => !needsUrls.has(pr.url) && fresh(pr));
    const found = list("issues");
    const hasPrs = Boolean(d.sources?.length || d.prError || (!d.at && (src.remote || src.repos.length)));
    const hasIssues = src.tracker !== "none";
    const canFilter = hasPrs && hasIssues;
    if (!canFilter) this.filter = "all";
    const showPrs = this.filter !== "jira" && hasPrs;
    const showIssues = this.filter !== "prs" && hasIssues;

    // The sidebar badge counts what needs you, whatever sections are shown.
    const badgeKey = scope.space ? "boards.space-needs" : "boards.profile-needs";
    const badgeScope = scope.space?.id ?? scope.profile;
    const badge = shared(badgeKey);
    if (!checking() && (badge?.scope !== badgeScope || badge?.count !== needsUrls.size)) {
      setShared(badgeKey, { scope: badgeScope, count: needsUrls.size });
    }

    const hue = scope.space ? spaceColor(t, scope.space.id) : t.accent;
    const accents = s.spaceColor !== "none" && Boolean(scope.space);
    const wash = s.spaceColor === "wash" && Boolean(scope.space);
    const compact = s.density === "compact";
    const spaceId = scope.space?.id;

    const rows = [];
    const configured = src.remote || src.repos.length || hasIssues;
    if (!d.at && configured && scope.space) {
      rows.push(h_flex().mx(6).px(10).pt(16).gap(8).items_center().text_size(12).text_color(t.muted)
        .child(svg(REFRESH).size(13).flex_none().text_color(t.dim).spin(1000))
        .child("Loading pull requests and issues…"));
    } else if (!scope.space || !d.at || (!hasPrs && !hasIssues)) {
      rows.push(this.emptyState(t, scope));
    } else {
      if (d.noOrigin && !src.repos.length && this.filter !== "jira") {
        rows.push(h_flex().mx(6).px(10).pt(12).gap(6).items_center().text_size(11).text_color(t.dim)
          .child("No GitHub remote in this space.")
          .child(div().id("boards-no-origin-sources").text_color(t.accent).font_medium().cursor_pointer()
            .hover(st => st.opacity(0.75)).on_click(() => openSources(spaceId)).child("Add repositories")));
      }
      const prError = d.prError ? `GitHub: ${d.prError}` : null;
      const needsOn = showPrs && s.sections.needs, waitingOn = showPrs && s.sections.waiting;
      if (needsOn) {
        const needs = [
          ...changes.map(p => this.prItem(t, s, p, "changes", "Changes requested", true)),
          ...reviews.map(p => this.prItem(t, s, p, "review", "Review")),
          ...approved.map(p => this.prItem(t, s, p, "approved", "Approved")),
        ];
        rows.push(this.section(t, "needs", "Needs you", needs.length, needs,
          { empty: "Nothing waiting on you", error: prError, spaceId, urgent: true, hue: accents ? hue : null, density: s.density }));
      }
      if (showIssues && s.sections.jira) {
        const scopeName = src.tracker === "jira" ? src.jira.join(", ") : src.tracker === "linear" ? src.linearTeam : "";
        const title = scopeName ? `${TRACKER_NAMES[src.tracker]} · ${scopeName}` : TRACKER_NAMES[src.tracker];
        rows.push(this.section(t, "jira", title, found.length,
          found.map(i => this.item(t, s, { id: `issue-${i.url}`, title: i.title, url: i.url, meta: i.key,
            age: i.updatedAt ? age(i.updatedAt) : null, chip: i.status ? this.chip(t, "status", i.status, compact) : null })),
          { empty: "No open issues assigned to you", error: d.issueError ? `${TRACKER_NAMES[src.tracker]}: ${d.issueError}` : null,
            spaceId, hue: accents ? hue : null, density: s.density }));
      }
      if (waitingOn) {
        rows.push(this.section(t, "waiting", "Waiting on others", waiting.length,
          waiting.map(p => this.prItem(t, s, p, "draft", "Draft")),
          { empty: "None of your PRs are waiting", error: needsOn ? null : prError, spaceId, hue: accents ? hue : null, density: s.density }));
      }
      if (showPrs && stale) rows.push(this.note(t, `${stale} PR${stale === 1 ? "" : "s"} older than ${s.staleDays} days hidden`));
      if (!hasIssues && spaceId && this.filter === "all") {
        rows.push(h_flex().id("boards-add-tracker").mx(6).mt(10).px(10).h(30).gap(6).items_center().rounded(6).cursor_pointer()
          .text_size(12).text_color(t.muted).hover(st => st.bg(t.hover).text_color(t.foreground))
          .on_click(() => openSources(spaceId))
          .child(svg(PLUS).size(13).flex_none().text_color(t.dim)).child("Add an issue tracker"));
      }
    }

    const updated = d.loading ? "Refreshing…" : d.at ? `Updated ${new Date(d.at).toTimeString().slice(0, 5)}` : "Refresh";
    const openSettings = () => openOverlay({ mod: "daily-boards", kind: "popup", width: 280, height: 500, props: { view: "settings" } });
    const header = h_flex().h(44).flex_none().pl(14).pr(8).gap(8).items_center().border_b_1().border_color(t.border)
      .when(accents && !wash, e => e.bg(tint(hue, "14")))
      .child(svg(LAYERS).size(14).flex_none().text_color(accents ? hue : t.muted))
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Boards"))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(scope.space?.name ?? scope.name))
      .when(canFilter, e => e.child(this.filterTabs(t)))
      .child(this.iconButton(t, "boards-refresh", REFRESH, updated, (_e, cx) => this.refresh(cx), { spin: Boolean(d.loading) }))
      .when(Boolean(spaceId), e => e.child(this.iconButton(t, "boards-sources", PEN, "Board sources", () => openSources(spaceId))))
      .child(this.iconButton(t, "boards-settings", GEAR, "Board settings", () => openSettings()));

    return div().size_full().bg(t.chrome).child(
      v_flex().size_full().text_size(12).when(wash, e => e.bg(tint(hue, "12")))
        .child(header)
        .child(v_flex().id("boards-list").flex_1().min_h(0).pb(12).overflow_y_scrollbar().children(rows)));
  }

  renderSettings() {
    const t = theme(), s = boardSettings();
    const close = () => closeOverlay(props().overlay);
    const segmented = (key, options) => h_flex().p(2).gap(2).rounded(8).bg(t.hover).children(options.map(([value, text]) => {
      const on = s[key] === value;
      return div().id(`boards-set-${key}-${value}`).flex_1().h(24).flex().items_center().justify_center().rounded(6)
        .text_size(11).cursor_pointer().text_color(on ? t.foreground : t.muted)
        .when(on, e => e.bg(t.surface).font_medium()).when(!on, e => e.hover(st => st.text_color(t.foreground)))
        .on_click(() => updateSettings({ [key]: value })).child(text);
    }));
    const toggles = (key, options) => v_flex().gap(1).children(options.map(([name, text]) => {
      const on = s[key][name];
      return h_flex().id(`boards-set-${key}-${name}`).h(28).px(6).gap(8).items_center().rounded(6).cursor_pointer()
        .hover(st => st.bg(t.hover)).on_click(() => updateSettings({ [key]: { ...s[key], [name]: !on } }))
        .child(div().size(16).flex_none().flex().items_center().justify_center().rounded(4)
          .when(on, e => e.bg(t.accent).child(svg(CHECK).size(12).text_color(t.accent_foreground)))
          .when(!on, e => e.border_1().border_color(t.input)))
        .child(div().text_size(12).text_color(t.foreground).child(text));
    }));
    const group = (title, body) => v_flex().gap(6)
      .child(div().text_size(11).font_medium().text_color(t.muted).child(title)).child(body);
    return v_flex().size_full().bg(t.popover).text_color(t.foreground)
      .child(h_flex().h(40).flex_none().pl(14).pr(8).items_center().justify_between()
        .child(div().text_size(13).font_semibold().child("Board settings"))
        .child(this.iconButton(t, "boards-settings-close", X, "Close", () => close())))
      .child(v_flex().id("boards-settings-body").flex_1().min_h(0).overflow_y_scrollbar().px(14).pb(14).gap(14)
        .child(group("Sections", toggles("sections", [["needs", "Needs you"], ["jira", "Issues"], ["waiting", "Waiting on others"]])))
        .child(group("Hide PRs older than", segmented("staleDays", [[7, "7d"], [14, "14d"], [30, "30d"], [90, "90d"], [0, "Keep all"]])))
        .child(group("Refresh", segmented("refreshMin", [[2, "2 min"], [5, "5 min"], [15, "15 min"], [0, "Manual"]])))
        .child(group("Density", segmented("density", [["comfortable", "Comfortable"], ["compact", "Compact"]])))
        .child(group("Space colour", segmented("spaceColor", [["none", "None"], ["accents", "Accents"], ["wash", "Wash"]])))
        .child(group("Card details", toggles("details", [["repo", "Repository and number"], ["age", "Age"], ["draft", "Draft label"]])))
        .child(h_flex().id("boards-settings-reset").pt(2).text_size(11).font_medium().text_color(t.accent).cursor_pointer()
          .hover(st => st.opacity(0.75)).on_click(() => setShared("boards.settings", null)).child("Reset to defaults")));
  }
}
