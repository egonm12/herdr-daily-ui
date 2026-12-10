// Open PRs and assigned Jira issues for the shown space, with settings in a gear popup.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { appHome, checking, closeOverlay, exec, openOverlay, panes, props, readTextFile, setShared, shared, spaces, theme, window } from "herdr";
import { activeProfile, profileOf, profileSettings } from "./profile.js";
import { rowLook, tint } from "./status.js";
import { color as spaceColor } from "./space-mark.js";

const FIELDS = "number,title,repository,isDraft,url,createdAt,updatedAt";
const JQL = "assignee = currentUser() AND statusCategory != Done";

// The Jira site for spaces that set none, from the untracked mods/daily-boards/local.json:
// { "jiraSite": "https://company.atlassian.net" }. Empty: such spaces show no Jira issues.
let LEGACY_JIRA_SITE = "";
async function loadLocal() {
  try {
    const site = JSON.parse(await readTextFile(`${appHome()}/mods/daily-boards/local.json`) ?? "{}").jiraSite;
    if (typeof site === "string") LEGACY_JIRA_SITE = site.trim().replace(/\/+$/, "").toLowerCase();
  } catch { /* no local settings */ }
}
const projectKey = /^[A-Z][A-Z0-9_]{0,30}$/;
const githubSource = /^[\w.-]+(?:\/[\w.-]+)?$/;
const unique = (items, key) => [...new Map(items.map(item => [key(item), item])).values()];
const errorText = error => String(error?.message ?? error).slice(0, 120);

function currentScope() {
  const profile = activeProfile();
  // Boards are per space only: profile-level sources are ignored.
  const settings = { ...profileSettings(profile), gh: [], jira: [], jiraSite: "" };
  const space = spaces().find(s => s.active && profileOf(s) === profile);
  const overrideMap = shared("boards.space-sources") ?? {};
  const hasOverride = Boolean(space && Object.prototype.hasOwnProperty.call(overrideMap, space.id));
  const override = hasOverride && overrideMap[space.id] && typeof overrideMap[space.id] === "object" ? overrideMap[space.id] : {};
  const rawGh = hasOverride ? (Array.isArray(override.gh) ? override.gh : []) : settings.gh;
  const gh = unique(rawGh.filter(item => typeof item === "string").map(slug => slug.trim()).filter(slug => githubSource.test(slug)), slug => slug.toLowerCase());
  const rawJira = hasOverride ? (Array.isArray(override.jira) ? override.jira : []) : settings.jira;
  const configuredProjects = [...new Set(rawJira.filter(item => typeof item === "string").map(key => key.trim().toUpperCase()).filter(key => projectKey.test(key)))];
  const legacyProject = !hasOverride && space && shared("boards.jira-projects")?.[space.id];
  const project = typeof legacyProject === "string" && projectKey.test(legacyProject) ? legacyProject : null;
  const projects = hasOverride ? configuredProjects : settings.jira.length ? configuredProjects : project ? [project] : [];
  const rawSite = hasOverride ? (typeof override.jiraSite === "string" ? override.jiraSite : "") : settings.jiraSite;
  const jiraHost = rawSite.trim().replace(/^https:\/\//i, "").replace(/\/+$/, "").toLowerCase();
  const jiraSite = jiraHost ? `https://${jiraHost}` : LEGACY_JIRA_SITE;
  const useOrigin = (hasOverride ? gh.length === 0 : !settings.gh.length) && Boolean(space);
  const tabs = useOrigin ? new Set(space.tabs.map(tab => tab.id)) : null;
  const cwd = tabs && (panes().find(p => tabs.has(p.tab) && p.terminal && p.cwd)?.cwd || space.folder);
  const origin = useOrigin ? [space.id, space.machine, cwd] : null;
  const key = JSON.stringify([profile, space?.id ?? null, hasOverride, settings.gh, gh, origin, settings.jira, projects, jiraSite]);
  return { profile, name: settings.name, space, cwd, gh, useOrigin, projects, project, jiraSite, key, hasOverride,
    invalidGh: gh.length === 0 && rawGh.length > 0,
    invalidJira: configuredProjects.length === 0 && rawJira.length > 0,
    canLinkProject: Boolean(space && !hasOverride && !settings.jira.length) };
}
async function githubRepo(scope) {
  if (!scope.cwd) return null;
  const r = await exec("git", ["remote", "get-url", "origin"], { cwd: scope.cwd, on: scope.space.machine, timeout: 4000 });
  if (r.code !== 0) return null;
  const match = /^(?:https?:\/\/github\.com\/|ssh:\/\/(?:git@)?github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+)\/?$/i.exec(r.stdout.trim());
  return match?.[1].replace(/\.git$/i, "") || null;
}
const age = (iso) => {
  const h = Math.max(0, (Date.now() - Date.parse(iso)) / 36e5);
  return h < 1 ? "now" : h < 24 ? `${Math.floor(h)}h` : `${Math.floor(h / 24)}d`;
};

async function search(source, args) {
  const isRepo = source.includes("/");
  const r = await exec("gh", ["search", "prs", isRepo ? "--repo" : "--owner", source,
    "--state", "open", "--limit", "50", "--json", FIELDS, ...args], { timeout: 60000 });
  if (r.code !== 0) throw new Error(r.stderr.trim() || "gh failed");
  return JSON.parse(r.stdout).filter(pr => {
    const repo = pr.repository?.nameWithOwner?.toLowerCase();
    return Boolean(repo && (isRepo ? repo === source.toLowerCase() : repo.startsWith(source.toLowerCase() + "/")));
  });
}

const prQueries = {
  mine: ["--author", "@me"],
  changes: ["--author", "@me", "--review", "changes_requested"],
  approved: ["--author", "@me", "--review", "approved"],
  reviews: ["--review-requested", "@me"],
};
async function github(scope) {
  const origin = scope.useOrigin ? await githubRepo(scope) : null;
  const sources = origin ? [origin] : scope.gh;
  const data = { sources, prError: scope.invalidGh ? "Set a GitHub owner or owner/repo." : null };
  await Promise.all(Object.entries(prQueries).map(async ([key, args]) => {
    const results = await Promise.allSettled(sources.map(source => search(source, args)));
    data[key] = unique(results.flatMap(result => result.status === "fulfilled" ? result.value : []), pr => pr.url);
    const error = results.find(result => result.status === "rejected");
    if (error) data.prError ??= errorText(error.reason);
  }));
  return data;
}

// Jira CLI takes its server from its local configuration. Match the profile to
// that trusted destination, never pass a profile-provided server to the CLI.
const jiraScript = `
config=\${JIRA_CONFIG_FILE:-$HOME/.config/.jira/.config.yml}
server=$(awk '
  /^server[[:space:]]*:/ {
    count++; sub(/^[^:]*:[[:space:]]*/, ""); sub(/[[:space:]]+$/, "");
    gsub(/^"|"$/, ""); sub(/\\/+$/, ""); print tolower($0)
  }
  END { if (count != 1) exit 1 }
' "$config" 2>/dev/null) || server=
if [ -z "$server" ] || [ "$server" != "$1" ]; then
  echo "Jira CLI config must target $1" >&2
  exit 1
fi
if [ "$server" = "$2" ]; then
  export JIRA_API_TOKEN="\${JIRA_API_TOKEN:-$ATLASSIAN_API_TOKEN}"
elif [ -z "$JIRA_API_TOKEN" ]; then
  echo "Configure JIRA_API_TOKEN for $1" >&2
  exit 1
fi
unset ATLASSIAN_API_TOKEN
exec jira --config "$config" issue list -p "$3" -q "$4" --plain --no-headers --columns key,status,summary --delimiter '|'
`;
async function jira(site, project) {
  if (!/^https:\/\/[a-z\d][a-z\d.-]*\.[a-z]{2,}$/.test(site)) throw new Error("Set a valid HTTPS Jira site URL.");
  const r = await exec("fnox", ["exec", "--", "sh", "-c", jiraScript, "boards-jira", site,
    LEGACY_JIRA_SITE, project, JQL], { timeout: 90000 });
  const text = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  if (/No result found/i.test(text)) return [];
  if (r.code !== 0) throw new Error(text.trim().split("\n").at(-1) || "jira failed");
  return r.stdout.split("\n").filter(Boolean).map((l) => {
    const [key, status, ...rest] = l.split("|").map((s) => s.trim());
    return { key, status, title: rest.join("|"), url: `${site}/browse/${key}` };
  }).filter(issue => issue.key.startsWith(`${project}-`) && /^\d+$/.test(issue.key.slice(project.length + 1)));
}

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
    this.projectInput = InputState.new({ placeholder: "Jira project key, such as TEAM" });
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
      const [prs, issues] = await Promise.all([
        github(scope).catch(reason => ({ sources: [], prError: errorText(reason) })),
        Promise.allSettled(scope.projects.map(project => jira(scope.jiraSite, project))),
      ]);
      if (this.results.get(scope.key) !== result) return;
      Object.assign(result, { mine: [], changes: [], approved: [], reviews: [] }, prs);
      result.issues = issues.flatMap(issue => issue.status === "fulfilled" ? issue.value : []);
      const error = issues.find(issue => issue.status === "rejected");
      result.jiraError = error ? errorText(error.reason) : scope.invalidJira ? "Set a Jira project key." : null;
      result.loading = false;
      result.at = Date.now();
      if (currentScope().key === scope.key) cx.notify();
    });
  }

  saveProject(scope, cx) {
    const current = currentScope();
    if (current.profile !== scope.profile || !current.canLinkProject || current.space.id !== scope.space.id) return;
    const project = this.projectInput.value().trim().toUpperCase();
    if (project && !projectKey.test(project)) {
      this.projectError = "Enter a Jira project key, such as TEAM, or leave it blank.";
      cx.notify();
      return;
    }
    const next = { ...(shared("boards.jira-projects") ?? {}) };
    if (project) next[scope.space.id] = project;
    else delete next[scope.space.id];
    setShared("boards.jira-projects", next);
    this.projectInput.blur();
    this.editing = null;
    cx.notify();
  }

  editProject(scope, editorKey, cx) {
    this.editing = editorKey;
    this.projectError = null;
    this.projectInput.set_value(scope.project ?? "");
    this.projectInput.focus();
    cx.notify();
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
    const copy = showCopy
      ? div().id(`${id}-copy`).size(22).flex_none().flex().items_center().justify_center().rounded(4).cursor_pointer()
        .hover(st => st.bg(t.hover)).tooltip(copied ? "Copied" : "Copy link")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => this.copy(id, url, cx))
        .child(svg(copied ? CHECK : COPY).size(12).flex_none().text_color(copied ? t.done : t.muted))
      : div().size(22).flex_none();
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

  section(t, key, title, count, rows, { empty, error, urgent = false, action, hue } = {}) {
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
    const out = [header];
    if (error) out.push(this.errorLine(t, error));
    if (!folded) {
      if (rows.length) out.push(...rows);
      else if (empty && !error) out.push(div().mx(6).px(26).py(6).text_size(12).text_color(t.dim).child(empty));
    }
    return v_flex().gap(2).pt(10).children(out);
  }

  errorLine(t, text) {
    return h_flex().mx(6).px(10).py(6).gap(8).items_center().rounded(6).bg(tint(t.blocked, "10"))
      .child(div().size(6).flex_none().rounded_full().bg(t.blocked))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.foreground).tooltip(text).child(text))
      .child(div().id(`boards-retry-${text.length}-${text.slice(0, 12)}`).flex_none().text_size(11).font_medium().text_color(t.accent)
        .cursor_pointer().hover(st => st.opacity(0.75)).on_click((_e, cx) => this.refresh(cx)).child("Retry"));
  }

  note(t, text, color) {
    return div().mx(6).px(10).py(6).text_size(11).text_color(color ?? t.dim).child(text);
  }

  emptyState(t, scope, editorKey) {
    const chooseSources = () => openOverlay({ mod: "daily-side", kind: "dialog", frame: "none", width: 460, height: 400,
      props: { profileView: "space-boards", space: scope.space.id } });
    if (!scope.space) return v_flex().px(18).pt(28).gap(8)
      .child(div().text_size(13).font_semibold().text_color(t.foreground).child("No space open"))
      .child(div().text_size(12).text_color(t.muted).child("Open a space to see the pull requests and Jira issues that belong to it."));
    return v_flex().px(18).pt(28).gap(10)
      .child(svg(LAYERS).size(20).text_color(t.dim))
      .child(div().text_size(13).font_semibold().text_color(t.foreground).child("Nothing linked to this space yet"))
      .child(div().text_size(12).text_color(t.muted)
        .child("Boards lists the pull requests that need you, your Jira issues and the PRs you are waiting on. It reads this space's GitHub remote, or the sources you choose."))
      .child(h_flex().pt(4).gap(8).flex_wrap()
        .child(this.button(t, "boards-choose-sources", "Choose sources", () => chooseSources(), { primary: true }))
        .when(Boolean(editorKey), e => e.child(this.button(t, "boards-link-jira", "Link Jira project",
          (_e, cx) => this.editProject(scope, editorKey, cx), { icon: PLUS }))));
  }

  projectEditor(t, scope) {
    return v_flex().mx(12).mt(10).p(10).gap(8).rounded(8).bg(t.surface).border_1().border_color(t.border)
      .child(div().text_size(11).font_medium().text_color(t.muted).child(`Jira project for ${scope.space.name}`))
      .child(div().h(28).px(8).rounded(6).border_1().border_color(t.input).bg(t.background)
        .child(Input.new(this.projectInput).h_full().text_size(12)))
      .child(div().text_size(11).text_color(this.projectError ? t.blocked : t.dim).child(this.projectError ?? "Leave blank to unlink Jira."))
      .child(h_flex().gap(8).justify_end()
        .child(this.button(t, "boards-cancel-project", "Cancel", (_e, cx) => { this.projectInput.blur(); this.editing = null; cx.notify(); }))
        .child(this.button(t, "boards-save-project", "Save", (_e, cx) => this.saveProject(scope, cx), { primary: true })));
  }

  // Render -----------------------------------------------------------------

  render(cx) {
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
    const scope = currentScope(), scopeKey = scope.key;
    const d = this.results.get(scopeKey) ?? {};
    const editorKey = scope.canLinkProject ? JSON.stringify([scope.profile, scope.space.id]) : null;
    if (this.editing && this.editing !== editorKey) {
      this.projectInput.blur();
      this.editing = null;
    }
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
    const issues = list("issues");
    const hasPrs = Boolean(scope.gh.length || d.sources?.length);
    const hasJira = Boolean(scope.projects.length || scope.invalidJira);
    const canFilter = (hasPrs || scope.invalidGh || Boolean(d.prError)) && hasJira;
    if (!canFilter) this.filter = "all";
    const showPrs = this.filter !== "jira" && (hasPrs || Boolean(d.prError));
    const showJira = this.filter !== "prs" && hasJira;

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
    const editing = editorKey !== null && this.editing === editorKey;

    const rows = [];
    if (editing) rows.push(this.projectEditor(t, scope));
    const configured = hasPrs || hasJira || scope.useOrigin || scope.invalidGh;
    if (!d.at && configured) {
      rows.push(h_flex().mx(6).px(10).pt(16).gap(8).items_center().text_size(12).text_color(t.muted)
        .child(svg(REFRESH).size(13).flex_none().text_color(t.dim).spin(1000))
        .child("Loading pull requests and issues…"));
    } else if (!d.at || (!hasPrs && !hasJira && !d.prError)) {
      if (!editing) rows.push(this.emptyState(t, scope, editorKey));
    } else {
      if (!hasPrs && !d.prError && scope.useOrigin && this.filter !== "jira") {
        rows.push(h_flex().mx(6).px(10).pt(12).gap(6).items_center().text_size(11).text_color(t.dim)
          .child("No GitHub remote for this space.")
          .when(Boolean(scope.space), e => e.child(div().id("boards-no-origin-sources").text_color(t.accent).font_medium().cursor_pointer()
            .hover(st => st.opacity(0.75))
            .on_click(() => openOverlay({ mod: "daily-side", kind: "dialog", frame: "none", width: 460, height: 400,
              props: { profileView: "space-boards", space: scope.space.id } }))
            .child("Choose sources"))));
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
          { empty: "Nothing waiting on you", error: prError, urgent: true, hue: accents ? hue : null }));
      }
      if (showJira && s.sections.jira) {
        const title = scope.projects.length ? `Jira · ${scope.projects.join(", ")}` : "Jira";
        const action = editorKey && !editing
          ? this.iconButton(t, "boards-edit-jira", PEN, "Change the Jira project", (_e, cx) => this.editProject(scope, editorKey, cx))
          : null;
        rows.push(this.section(t, "jira", title, issues.length,
          issues.map(i => this.item(t, s, { id: `jira-${i.key}`, title: i.title, url: i.url, meta: i.key,
            chip: i.status ? this.chip(t, "status", i.status, compact) : null })),
          { empty: "No open issues assigned to you", error: d.jiraError ? `Jira: ${d.jiraError}` : null, action, hue: accents ? hue : null }));
      }
      if (waitingOn) {
        rows.push(this.section(t, "waiting", "Waiting on others", waiting.length,
          waiting.map(p => this.prItem(t, s, p, "draft", "Draft")),
          { empty: "None of your PRs are waiting", error: needsOn ? null : prError, hue: accents ? hue : null }));
      }
      if (showPrs && stale) rows.push(this.note(t, `${stale} PR${stale === 1 ? "" : "s"} older than ${s.staleDays} days hidden`));
      if (!hasJira && editorKey && !editing && this.filter === "all") {
        rows.push(h_flex().id("boards-add-jira").mx(6).mt(10).px(10).h(30).gap(6).items_center().rounded(6).cursor_pointer()
          .text_size(12).text_color(t.muted).hover(st => st.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.editProject(scope, editorKey, cx))
          .child(svg(PLUS).size(13).flex_none().text_color(t.dim)).child("Link Jira project"));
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
        .child(group("Sections", toggles("sections", [["needs", "Needs you"], ["jira", "Jira issues"], ["waiting", "Waiting on others"]])))
        .child(group("Hide PRs older than", segmented("staleDays", [[7, "7d"], [14, "14d"], [30, "30d"], [90, "90d"], [0, "Keep all"]])))
        .child(group("Refresh", segmented("refreshMin", [[2, "2 min"], [5, "5 min"], [15, "15 min"], [0, "Manual"]])))
        .child(group("Density", segmented("density", [["comfortable", "Comfortable"], ["compact", "Compact"]])))
        .child(group("Space colour", segmented("spaceColor", [["none", "None"], ["accents", "Accents"], ["wash", "Wash"]])))
        .child(group("Card details", toggles("details", [["repo", "Repository and number"], ["age", "Age"], ["draft", "Draft label"]])))
        .child(h_flex().id("boards-settings-reset").pt(2).text_size(11).font_medium().text_color(t.accent).cursor_pointer()
          .hover(st => st.opacity(0.75)).on_click(() => setShared("boards.settings", null)).child("Reset to defaults")));
  }
}
