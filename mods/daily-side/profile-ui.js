import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { props, closeOverlay, readTextFile, appHome, spaces, agents, knownAgents, checking, openOverlay, pickFolder, setShared, settings, shared } from "herdr";
import { profiles, activeProfile, setProfile, profileOf, profileAssignment, moveSpace, updateProfile, addProfile, reorderProfile, deleteProfile, hiddenNeeds } from "./profile.js";
import { waitingByProfile, waitChip } from "./elsewhere.js";
import { DEFAULT_THEME, clearSpaceTheme, overridingSpaces, profileTheme, setSpaceTheme, spaceTheme, themePicker } from "./theme.js";

const COLORS = ["#486bca", "#398650", "#9258b5", "#217f82", "#a84a76", "#945828", "#6b7280"];
const safeId = value => String(value).replace(/[^a-zA-Z0-9_-]/g, "-");
// Windows draw no frame: the card sits 32 px in (44 at the bottom) so its shadow shows.
const shadowRoom = card => div().id("shadow-room").size_full().pt(32).px(32).pb(44).child(card);
const wash = (t, a) => /^#[0-9a-f]{6}$/i.test(t.accent ?? "") ? t.accent + a : t.selected;
const label = (t, text) => div().text_size(12).text_color(t.muted).child(text);

export class ProfileOverlay extends View {
  constructor(p, cx) {
    super();
    this.p = p ?? props() ?? {};
    this.states = {};
    this.error = "";
    this.deleteTo = "";
    this.confirmDelete = false;
    this.section = this.p.section ?? "general";
    this.availableAgents = this.p.agentOptions ?? [];
    if (this.p.profileView === "space-boards") this.loadSpaceSources();
    const list = profiles();
    this.pickerIndex = Math.max(0, list.findIndex(x => x.id === activeProfile()));
    this.scroll = ScrollHandle.new();
    this.agentIndex = Math.max(0, this.availableAgents.findIndex(a => a.key === this.p.agent));
    this.agentError = "";
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.selected = list.find(x => x.id === this.p.profile)?.id ?? activeProfile() ?? list[0]?.id;
    if (this.p.profileView === "settings" && !this.p.moveSpace) this.resetStates(list.find(x => x.id === this.selected));
    if (!checking() && this.p.profileView === "settings" && !this.p.moveSpace) cx.spawn(async cx => {
      try {
        const table = JSON.parse(await readTextFile(`${appHome()}/programs.json`) ?? "{}").programs ?? {};
        this.availableAgents = Object.entries(table).filter(([, v]) => Array.isArray(v.run)).map(([key, v]) => ({ key, name: v.name ?? key, icon: v.icon ?? null, tint: !!v.tint, installed: true }));
      }
      catch (e) { this.agentError = String(e.message ?? e); }
      cx.notify();
    });
  }
  clearStates() {
    for (const state of Object.values(this.states)) state.release?.();
    this.states = {};
  }
  close() { this.clearStates(); this.scroll?.release(); }
  resetStates(profile) {
    this.clearStates();
    if (!profile) return;
    const fields = { name: profile.name, mark: profile.mark, rule: "", newFolder: profile.newFolder, gh: (profile.gh ?? []).join(", "), jiraSite: profile.jiraSite, jira: (profile.jira ?? []).join(", ") };
    for (const [key, value] of Object.entries(fields)) {
      const placeholder = { rule: "~/development/private", newFolder: "~/development", gh: "owner, organization", jiraSite: "company.atlassian.net", jira: "PROJECT, PROJECT2" }[key] ?? "";
      const state = this.states[key] = InputState.new({ value: value ?? "", placeholder });
      if (["rule", "newFolder"].includes(key)) continue;
      state.on("change", (_e, cx) => {
        const values = ["gh", "jira"].includes(key) ? state.value().split(",").map(x => x.trim()).filter(Boolean) : state.value();
        this.apply({ [key]: values });
        cx.notify();
      });
    }
  }
  renderMove(t, list, close) {
    const space = spaces().find(s => s.id === this.p.moveSpace);
    const current = space ? profileOf(space) : null;
    const destinations = list.filter(p => p.id !== current);
    return v_flex().id("profile-move-space-dialog").w(400).max_h(600).min_h(0).p(16).gap(10).bg(t.popover).rounded(12).border(1).border_color(t.border)
      .track_focus(this.handle).on_key_down(e => { if (e.key === "escape") close(); })
      .children([
        div().id("profile-move-space-title").text_size(15).font_semibold().text_color(t.foreground).child("Move space"),
        div().id("profile-move-space-name").text_size(12).text_color(t.muted).child(space ? `Choose a profile for “${space.name}”.` : "This space is no longer available."),
        v_flex().id("profile-move-destinations").flex_1().min_h(0).gap(4).overflow_y_scrollbar().children(destinations.map(p =>
          this.button(`profile-move-target-${safeId(p.id)}`, `${this.deleteTo === p.id ? "✓ " : ""}${p.name}`, (_e, cx) => { this.deleteTo = p.id; cx.notify(); }, t)
        )),
        h_flex().id("profile-move-actions").gap(8).children([
          this.button("profile-move-confirm", this.confirmDelete ? `Confirm move to ${destinations.find(p => p.id === this.deleteTo)?.name ?? "…"}` : "Move space", (_e, cx) => {
            if (!space || !destinations.some(p => p.id === this.deleteTo)) { this.error = "Choose a destination profile first."; cx.notify(); return; }
            if (!this.confirmDelete) { this.confirmDelete = true; cx.notify(); return; }
            try { moveSpace(space.id, this.deleteTo); close(); }
            catch (e) { this.error = String(e.message ?? e); cx.notify(); }
          }, t, true),
          this.button("profile-move-cancel", "Cancel", close, t)
        ]),
        ...(this.error ? [div().id("profile-move-error").text_size(11).text_color(t.blocked).child(this.error)] : [])
      ]);
  }
  apply(patch) {
    try {
      updateProfile(this.selected, patch);
      this.error = "";
      return true;
    } catch (e) { this.error = String(e.message ?? e); return false; }
  }
  field(key, t) {
    const id = `profile-${safeId(this.selected)}-${key}`;
    const state = this.states[key];
    if (!state) return div().id(id).text_color(t.blocked).child("Input unavailable");
    return Input.new(state).id(id).h(32).w_full().px(8).rounded(6).border(1).border_color(t.input).bg(t.background).text_color(t.foreground);
  }
  loadSpaceSources() {
    this.clearStates();
    const own = (shared("boards.space-sources") ?? {})[this.p.space];
    const source = own ?? {};
    this.customSources = Boolean(own);
    for (const [key, value] of Object.entries({ gh: source.gh?.join(", "), jiraSite: source.jiraSite, jira: source.jira?.join(", ") })) {
      this.states[key] = InputState.new({ value: value ?? "", placeholder: { gh: "owner, organization", jiraSite: "company.atlassian.net", jira: "PROJECT, PROJECT2" }[key] });
    }
  }
  saveSpaceSources() {
    if (!spaces().some(s => s.id === this.p.space)) { this.error = "This space is no longer available."; return false; }
    const all = { ...(shared("boards.space-sources") ?? {}) };
    if (this.customSources) {
      const split = key => [...new Set(this.states[key].value().split(",").map(s => s.trim()).filter(Boolean))];
      const gh = split("gh"), jira = split("jira").map(s => s.toUpperCase());
      const jiraSite = this.states.jiraSite.value().trim().replace(/^https:\/\//i, "").replace(/\/$/, "").toLowerCase();
      if (gh.some(s => !/^[a-z\d][a-z\d-]{0,38}$/i.test(s))) { this.error = "Use GitHub account or organization names, separated by commas."; return false; }
      if (jiraSite && !/^[a-z0-9][a-z0-9-]*\.atlassian\.net$/.test(jiraSite)) { this.error = "Use an atlassian.net site without a path."; return false; }
      if (jira.some(s => !/^[A-Z][A-Z0-9_]{0,30}$/.test(s))) { this.error = "Use Jira project keys, separated by commas."; return false; }
      all[this.p.space] = { gh, jiraSite, jira };
    } else delete all[this.p.space];
    setShared("boards.space-sources", all);
    return true;
  }
  renderSpaceBoards(t, close) {
    const space = spaces().find(s => s.id === this.p.space);
    return v_flex().id("space-boards-settings").size_full().min_w(0).gap(10).p(16).rounded(12).bg(t.popover).text_color(t.foreground)
      .track_focus(this.handle).on_key_down(e => { if (e.key === "escape") close(); }).children([
        div().text_size(15).font_semibold().child("Space Boards"),
        div().truncate().text_size(12).text_color(t.muted).child(space?.name ?? "Space unavailable"),
        v_flex().flex_1().min_h(0).gap(8).overflow_y_scrollbar().children(space ? [
          this.button("space-boards-source", this.customSources ? "Use automatic sources instead" : "Customize for this space", () => { this.customSources = !this.customSources; this.error = ""; }, t),
          ...(this.customSources ? [label(t,"GitHub owners (comma separated)"), this.field("gh",t), label(t,"Jira site"), this.field("jiraSite",t), label(t,"Jira project keys (comma separated)"), this.field("jira",t), label(t,"Leave owners empty to use this space’s GitHub remote. Leave Jira projects empty to turn off Jira for this space.")]
            : [label(t,"This space shows pull requests from its GitHub remote and its linked Jira project, if any.")]),
        ] : []),
        ...(this.error ? [div().text_color(t.blocked).text_size(12).child(this.error)] : []),
        h_flex().justify_end().gap(8).children([this.button("space-boards-cancel","Cancel",close,t), this.button("space-boards-save","Save",()=>{ if (this.saveSpaceSources()) close(); },t)])
      ]);
  }
  renderSpaceTheme(t, close) {
    const space = spaces().find(s => s.id === this.p.space);
    const owner = space ? profileOf(space) : null, profile = profiles().find(p => p.id === owner);
    const pt = profileTheme(owner), inherited = { light: pt.light ?? DEFAULT_THEME.light, dark: pt.dark ?? DEFAULT_THEME.dark };
    return v_flex().id("space-theme-settings").size_full().min_w(0).gap(10).p(16).rounded(12).shadow_lg().bg(t.popover).border(1).border_color(t.border).text_color(t.foreground)
      .track_focus(this.handle).on_key_down(e => { if (e.key === "escape" || e.key === "enter") close(); }).children([
        div().text_size(15).font_semibold().child("Space theme"),
        div().truncate().text_size(12).text_color(t.muted).child(space ? `${space.name} · otherwise follows ${profile?.name ?? "its profile"}` : "Space unavailable"),
        v_flex().flex_1().min_h(0).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).overflow_y_scrollbar().children(space
          ? [themePicker(t, "space-theme", spaceTheme(space.id), inherited, "Profile theme", (slot, name) => setSpaceTheme(space.id, slot, name))] : []),
        h_flex().justify_end().child(this.button("space-theme-done", "Done", close, t)),
      ]);
  }
  button(id, text, action, t, danger = false) {
    return h_flex().id(id).h(30).px(8).items_center().justify_center().rounded(6).border(1)
      .border_color(danger ? t.blocked : t.input).text_color(danger ? t.blocked : t.foreground)
      .cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((e, cx) => { action(e, cx); cx.notify(); }).child(text);
  }
  render(t) {
    const mode = this.p.profileView ?? "picker";
    const list = profiles();
    const selected = list.find(p => p.id === this.selected) ?? list.find(p => p.id === activeProfile()) ?? list[0];
    const mark = (p, size = 22) => h_flex().id(`profile-mark-${safeId(p.id)}`).w(size).h(size).flex_none().items_center().justify_center().rounded(6).bg(p.color).text_color("#ffffff").text_size(11).font_semibold().child(p.mark || "?");
    const close = () => closeOverlay(this.p.overlay);

    if (mode === "picker") {
      const count = list.length;
      this.pickerIndex = Math.min(this.pickerIndex, Math.max(0, count - 1));
      // Fixed heights: keep in sync with openProfilePicker in main.js (84 + 38 per profile).
      return v_flex().id("daily-profile-picker").size_full().min_h(0).p(6).bg(t.popover).rounded(8).border(1).border_color(t.border)
        .track_focus(this.handle).on_key_down((e, cx) => {
          if (e.key === "escape") { close(); return; }
          if (["down", "up", "home", "end"].includes(e.key)) {
            this.pickerIndex = e.key === "home" ? 0 : e.key === "end" ? count - 1 : (this.pickerIndex + (e.key === "down" ? 1 : -1) + count) % count;
            this.scroll.scroll_to_item(this.pickerIndex);
            cx.notify();
          } else if (e.key === "enter" || e.key === "space") {
            const p = list[this.pickerIndex]; if (p) { setProfile(p.id); close(); }
          }
        }).children([
          h_flex().id("daily-profile-picker-title").h(28).flex_none().px(10).items_center().text_size(11).text_color(t.muted).child("Switch profile"),
          v_flex().id("daily-profile-picker-list").flex_1().min_h(0).gap(2).overflow_y_scrollbar().track_scroll(this.scroll).children((this.waitBy = waitingByProfile(agents()), list).map((p, i) => {
            const wait = p.id === activeProfile() ? null : this.waitBy.get(p.id);
            return h_flex().id(`profile-pick-${safeId(p.id)}`).w_full().h(36).flex_none().px(10).gap(10).items_center().rounded(8)
              .bg(i === this.pickerIndex ? t.hover : t.popover).hover(x => x.bg(t.hover)).cursor_pointer()
              .on_click(() => { setProfile(p.id); close(); })
              .children([mark(p), div().id(`profile-pick-name-${safeId(p.id)}`).flex_1().min_w(0).truncate().text_color(t.foreground).child(p.name),
                ...(i < 9 ? [div().id(`profile-pick-shortcut-${safeId(p.id)}`).text_size(10).text_color(t.dim).child(`⌃⌘${i + 1}`)] : []),
                h_flex().id(`profile-pick-trailing-${safeId(p.id)}`).min_w(42).flex_none().gap(4).items_center().justify_end().children([
                  h_flex().flex_none().justify_end().child(waitChip(t, wait, `profile-pick-needs-${safeId(p.id)}`)),
                  div().id(`profile-pick-active-${safeId(p.id)}`).w(12).text_color(t.accent).child(p.id === activeProfile() ? "✓" : "")
                ])]);
          })),
          v_flex().id("profile-picker-divider-wrap").h(9).flex_none().justify_center().px(4)
            .child(div().id("profile-picker-divider").h(1).w_full().bg(t.border)),
          h_flex().id("profile-picker-manage").w_full().h(34).flex_none().px(10).gap(10).items_center().rounded(8)
            .hover(x => x.bg(t.hover)).cursor_pointer()
            .on_click(() => {
              close();
              openOverlay({ mod: "daily-side", kind: "window", key: "daily-profiles", frame: "none", width: 884, height: 696, props: { profileView: "settings", profile: activeProfile() } });
            })
            .child(div().id("profile-picker-manage-label").flex_1().min_w(0).truncate().text_color(t.foreground).child("Manage profiles…"))
        ]);
    }

    if (mode === "agent-picker") {
      const items = this.availableAgents;
      const choose = a => { if (!a) return; updateProfile(this.p.profile, { agent: a.key }); close(); };
      return v_flex().id("profile-agent-dropdown").size_full().p(4).rounded(8).bg(t.popover).border(1).border_color(t.input).shadow_md()
        .track_focus(this.handle).on_key_down((e,cx) => {
          if (e.key === "escape") close();
          else if (e.key === "enter") choose(items[this.agentIndex]);
          else if (e.key === "up" || e.key === "down") {
            this.agentIndex = (this.agentIndex + (e.key === "up" ? -1 : 1) + items.length) % items.length;
            this.scroll.scroll_to_item(this.agentIndex);
            cx.notify();
          }
        }).child(v_flex().id("profile-agent-options").size_full().track_scroll(this.scroll).overflow_y_scrollbar().children(items.map((a,i) =>
          h_flex().id(`profile-agent-${safeId(a.key || "shell")}`).h(30).flex_none().px(8).gap(8).items_center().rounded(4).cursor_pointer().hover(e=>e.bg(t.hover))
            .when(this.agentIndex===i,e=>e.bg(t.raised)).on_click(()=>choose(a))
            .child(div().w(14).flex_none().child(this.p.agent===a.key?"✓":""))
            .child(div().w(16).h(16).flex_none().when(!!a.icon, e => e.child(a.tint ? svg(a.icon).size(16).text_color(t.foreground) : image(a.icon).size(16))))
            .child(div().flex_1().min_w(0).truncate().child(a.name))
        )));
    }
    if (mode === "space-boards") return this.renderSpaceBoards(t, close);
    if (mode === "space-theme") return shadowRoom(this.renderSpaceTheme(t, close));
    if (mode === "settings" && this.p.moveSpace) return this.renderMove(t, list, close);
    if (!selected) return div().id("daily-profile-empty").p(16).text_color(t.muted).child("No profiles");
    this.selected = selected.id;
    const section = (id, title, help, children) => v_flex().id(`profile-section-${id}`).w_full().py(10).gap(8).border_b(1).border_color(t.border).children([
      div().id(`profile-section-title-${id}`).text_size(13).font_semibold().text_color(t.foreground).child(title),
      div().id(`profile-section-help-${id}`).text_size(11).text_color(t.muted).child(help), ...children
    ]);
    const fieldRow = (id, title, field) => h_flex().id(`profile-field-row-${id}`).w_full().gap(12).items_center().children([
      div().id(`profile-field-label-${id}`).w(145).flex_none().text_size(12).text_color(t.muted).child(title),
      div().id(`profile-field-control-${id}`).flex_1().min_w(0).child(field)
    ]);
    const destinations = list.filter(p => p.id !== selected.id);
    const profileList = v_flex().id("profile-settings-navigation").w(188).flex_none().min_h(0).gap(4).overflow_y_scrollbar().children([
      ...list.map((p, i) => h_flex().id(`profile-select-${safeId(p.id)}`).w_full().h(40).flex_none().px(6).gap(8).items_center().rounded(8).relative()
        .when(p.id === selected.id, x => x.bg(wash(t, "1f")).child(div().absolute().left(0).top(10).bottom(10).w(3).rounded_full().bg(t.accent)))
        .when(p.id !== selected.id, x => x.hover(y => y.bg(t.hover))).cursor_pointer()
        .on_click((_e, cx) => { if (this.selected !== p.id) this.resetStates(p); this.selected = p.id; if (p.id !== activeProfile()) setProfile(p.id); this.agentOpen = false; this.confirmDelete = false; this.deleteTo = ""; this.error = ""; cx.notify(); })
        .children([mark(p), div().id(`profile-select-name-${safeId(p.id)}`).flex_1().min_w(0).truncate()
            .text_color(p.id === selected.id ? t.foreground : t.muted).when(p.id === selected.id, x => x.font_semibold()).child(p.name),
          // Reorder arrows only on the profile being edited, so the selection reads at a glance.
          ...(p.id === selected.id ? [
            this.button(`profile-order-up-${safeId(p.id)}`, "↑", () => reorderProfile(p.id, -1), t).w(26).h(26).when(i === 0, el => el.opacity(0.35)),
            this.button(`profile-order-down-${safeId(p.id)}`, "↓", () => reorderProfile(p.id, 1), t).w(26).h(26).when(i === list.length - 1, el => el.opacity(0.35))] : [])])
        .on_key_down((e, cx) => { if (e.key === "Enter" || e.key === " ") { this.resetStates(p); this.selected = p.id; if (p.id !== activeProfile()) setProfile(p.id); cx.notify(); } })),
      this.button("profile-add", "+ New profile", () => {
        try { const p = addProfile(); this.resetStates(p); this.selected = p.id; setProfile(p.id); this.error = ""; }
        catch (e) { this.error = String(e.message ?? e); }
      }, t)
    ]);

    const profileFields = section("identity", "Profile", "Name, sidebar mark, and color.", [
      fieldRow("name", "Name", this.field("name", t)),
      fieldRow("mark", "Sidebar mark", this.field("mark", t)),
      fieldRow("color", "Profile color", h_flex().id("profile-colors").gap(8).children(COLORS.map((c, i) =>
        div().id(`profile-color-${i}`).w(22).h(22).rounded(6).bg(c).cursor_pointer().on_click(() => this.apply({ color: c }))
          .when(c === selected.color, x => x.border(2).border_color(t.foreground)))))
    ]);
    const addRule = () => {
      const path = this.states.rule.value().trim();
      if (!path) { this.error = "Enter a folder path first."; return; }
      if (this.apply({ rules: [...selected.rules, path] })) this.states.rule.set_value("");
    };
    const folderControls = v_flex().w_full().gap(8).children([
      label(t, selected.newFolder ? `Current: ${selected.newFolder}` : "No start folder set. New spaces use the current folder, or home if this profile has no space open."),
      h_flex().gap(6).items_center().children([
        div().flex_1().min_w(0).child(this.field("newFolder", t)),
        this.button("profile-folder-browse", "Browse…", (_e,cx) => {
          const id = selected.id;
          cx.spawn(async c => {
            try {
              const path = await pickFolder({ prompt: "Choose a start folder" });
              if (path && this.selected === id && this.apply({ newFolder: path })) this.states.newFolder.set_value(path);
            } catch (e) { this.error = String(e.message ?? e); }
            c.notify();
          });
        }, t),
        this.button("profile-folder-apply", "Set", () => this.apply({ newFolder: this.states.newFolder.value() }), t)
      ])
    ]);
    const rules = v_flex().w_full().gap(6).children([
      ...(selected.rules.length ? selected.rules.map((path,i) => h_flex().gap(8).items_center().children([
        div().flex_1().min_w(0).truncate().text_size(12).child(path),
        this.button(`profile-remove-rule-${i}`, "Remove", () => this.apply({ rules: selected.rules.filter((_, n) => n !== i) }), t)
      ])) : [label(t, "No folder rules. Existing spaces keep their manual or default assignment.")]),
      h_flex().gap(6).items_center().children([div().flex_1().min_w(0).child(this.field("rule",t)), this.button("profile-add-rule", "Add rule",addRule,t)])
    ]);
    const spaceRows = spaces().filter(s => profileOf(s) === selected.id);
    const spaceControls = v_flex().id("profile-space-assignment-list").w_full().max_h(220).min_h(0).gap(4).overflow_y_scrollbar().children(spaceRows.length ? spaceRows.map(s => {
      const assignment = profileAssignment(s);
      return h_flex().id(`profile-space-row-${safeId(s.id)}`).w_full().min_w(0).px(8).py(6).gap(6).items_center().rounded(8).bg(t.background).children([
        v_flex().flex_1().min_w(0).gap(1).children([
          div().truncate().text_color(t.foreground).child(s.name),
          div().truncate().text_size(11).text_color(t.muted).child(assignment.reason === "rule" ? `Rule: ${assignment.rule}` : assignment.reason === "manual" ? "Manual assignment" : "Default assignment")
        ]),
        this.button(`profile-space-boards-${safeId(s.id)}`, "Boards…", () => {
          openOverlay({ mod: "daily-side", kind: "dialog", frame: "none", width: 460, height: 400, props: { profileView: "space-boards", space: s.id } });
        }, t).flex_none(),
        ...(destinations.length ? [this.button(`profile-space-move-${safeId(s.id)}`, "Move…", () => {
          openOverlay({ mod: "daily-side", kind: "dialog", frame: "none", width: 420, height: 420, props: { profileView: "settings", profile: selected.id, moveSpace: s.id } });
        }, t).flex_none()] : [])
      ]);
    }) : [div().id("profile-spaces-empty").text_size(12).text_color(t.muted).child("No spaces assigned to this profile.")]);
    const destinationSelector = v_flex().id("profile-delete-destination").w_full().gap(4).children([
      div().id("profile-delete-destination-label").text_size(12).text_color(t.muted).child("Move spaces to"),
      ...destinations.map(p => this.button(`profile-delete-to-${safeId(p.id)}`, `${this.deleteTo === p.id ? "✓ " : ""}${p.name}`, (_e, cx) => { this.deleteTo = p.id; cx.notify(); }, t))
    ]);
    const deleteSection = section("delete", "Delete profile", `Spaces stay open and will be reassigned. ${spaceRows.length} space${spaceRows.length === 1 ? "" : "s"} currently belong here.`, [
      ...(this.confirmDelete && destinations.length ? [destinationSelector] : []),
      h_flex().id("profile-delete-actions").w_full().gap(8).items_center().children([
        this.button("profile-delete-start", this.confirmDelete ? "Cancel" : "Delete profile…", (_e, cx) => {
          if (list.length <= 1) return;
          if (this.confirmDelete) { this.confirmDelete = false; this.deleteTo = ""; }
          else { this.confirmDelete = true; this.deleteTo = ""; }
          cx.notify();
        }, t, true).when(list.length <= 1, el => el.opacity(0.35)),
        ...(this.confirmDelete ? [
          div().id("profile-delete-warning").flex_1().text_size(11).text_color(t.blocked).child(spaceRows.length ? "Choose a destination before permanently deleting." : "This cannot be undone. Choose a destination to continue."),
          this.button("profile-delete-confirm", "Permanently delete", () => {
            if (!this.deleteTo || !destinations.some(p => p.id === this.deleteTo)) { this.error = "Choose a destination profile first."; return; }
            try {
              deleteProfile(selected.id, this.deleteTo);
              this.selected = activeProfile(); this.resetStates(profiles().find(p => p.id === this.selected)); this.confirmDelete = false; this.deleteTo = ""; this.error = "";
            } catch (e) { this.error = String(e.message ?? e); }
          }, t, true)
        ] : [])
      ])
    ]);
    const agentItems = [{ key: "", name: "Shell (no agent)", installed: true }, ...this.availableAgents.filter(a => a.installed || a.key === selected.agent)];
    const currentAgent = agentItems.find(a => a.key === selected.agent)?.name ?? selected.agent;
    const agentPicker = v_flex().w_full().gap(4).children([
      h_flex().id("profile-agent-toggle").h(32).px(8).gap(6).items_center().rounded(6).border(1).border_color(t.input).hover(e=>e.bg(t.hover)).cursor_pointer()
        .accessibility_label(`Default agent: ${currentAgent}`)
        .on_size_change(size=>{this.agentWidth=size.width;})
        .on_mouse_down("left", e=>{
          this.agentAnchor = e.local_position ? { x:e.position.x-e.local_position.x, y:e.position.y-e.local_position.y+35*(settings().zoom || 1) } : null;
        })
        .on_click(()=>openOverlay({ mod:"daily-side", kind:"popup", frame:"none", width:Math.max(180,(this.agentWidth ?? 240)/(settings().zoom || 1)), height:Math.min(190,agentItems.length*30+10),
          ...(this.agentAnchor ? {at:this.agentAnchor} : {}), props:{profileView:"agent-picker",profile:selected.id,agent:selected.agent,agentOptions:agentItems.map(({key,name,icon,tint})=>({key,name,icon,tint}))} }))
        .child(div().flex_1().min_w(0).truncate().child(currentAgent)).child(svg("mods/workspace-chrome/chevron-down.svg").size(14)),
      ...(this.agentError ? [label(t,"Could not load installed agents.")] : [])
    ]);
    const sections = {
      general: [profileFields, section("agent", "New tabs", "Choose an agent, or open a shell without starting one.", [fieldRow("agent", "New tab starts with", agentPicker)])],
      theme: [section("theme", "Theme", "Used by every space in this profile. A space can override it from its right-click menu (Theme…).", [
          ...overridingSpaces(selected.id).map(s => h_flex().id(`profile-theme-override-${safeId(s.id)}`).w_full().px(10).py(8).gap(8).items_center().rounded(8)
            .bg(t.selected).border(1).border_color(t.accent).children([
              div().flex_1().min_w(0).text_size(12).text_color(t.foreground)
                .child(`“${s.name}” uses its own theme${s.active ? " (the space shown now)" : ""}, so this choice doesn't show there.`),
              this.button(`profile-theme-clear-${safeId(s.id)}`, "Use profile theme", () => clearSpaceTheme(s.id), t).flex_none(),
            ])),
          themePicker(t, `profile-theme-${safeId(selected.id)}`, profileTheme(selected.id), DEFAULT_THEME, "Layout default", (slot, name) => this.apply({ theme: { ...profileTheme(selected.id), [slot]: name } }))
      ])],
      spaces: [section("spaces", "Assigned spaces", "Manage Boards sources or move a space to another profile.", [spaceControls]),
        section("folders", "Folder defaults", "Folder rules assign matching spaces automatically. The most specific match wins; manual assignments take priority.", [
          fieldRow("new-folder", "Start folder", folderControls), fieldRow("rules", "Folder rules", rules)
        ])],
      manage: [deleteSection]
    };
    const details = v_flex().id("profile-settings-content").flex_1().min_w(0).min_h(0).gap(8).children([
      h_flex().h(32).flex_none().items_center().gap(4).children([["general","General"],["theme","Theme"],["spaces","Spaces"],["manage","Manage"]].map(([key,title]) =>
        this.button(`profile-section-tab-${key}`,title,()=>{ this.section=key; this.agentOpen=false; this.error=""; this.confirmDelete=false; }, t)
          .when(this.section===key,e=>e.bg(wash(t, "1f")).border_color(t.accent).text_color(t.accent).font_semibold())
      )),
      ...(this.error ? [div().id("profile-settings-error").text_size(12).text_color(t.blocked).child(this.error)] : []),
      v_flex().id(`profile-settings-page-${this.section}`).flex_1().min_h(0).w_full().overflow_y_scrollbar().children(sections[this.section])
    ]);
    return shadowRoom(v_flex().id("daily-profile-settings").size_full().max_w(900).min_h(0).p(14).gap(10).bg(t.popover).rounded(12).shadow_lg().border(1).border_color(t.border).text_color(t.foreground)
      .track_focus(this.handle).on_key_down(e => { if (e.key === "escape") close(); })
      .children([
        h_flex().id("profile-settings-header").w_full().h(34).flex_none().gap(8).items_center().children([
          h_flex().id("profile-settings-title").flex_1().min_w(0).gap(8).items_center().children([
            div().flex_none().text_size(15).font_semibold().child("Profiles"),
            div().flex_none().text_size(15).text_color(t.dim).child("›"),
            mark(selected, 20),
            div().min_w(0).truncate().text_size(15).font_semibold().child(selected.name),
          ]),
          this.button("profile-settings-close", "Close", close, t)
        ]),
        h_flex().id("profile-settings-body").on_mouse_down("left", (_e, cx) => cx.stop_propagation()).flex_1().min_h(0).items_stretch().gap(12).children([profileList, details])
      ]));
  }
}
