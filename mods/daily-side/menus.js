import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { closeOverlay, exec, keys, layout, machines, openOverlay, panes, props, run, setShared, shared, spaces, terminals, window } from "herdr";
import { panels, findNode, panelOpen, togglePanel } from "./sidebar.js";
import { flag } from "./flags.js";
import { rememberTab } from "./reopen.js";
import { activeProfile, addProfile, profiles, reorderProfile, setProfile } from "./profile.js";
import { coreMachines, DEFAULT_COLOR, PALETTE, markFill, place } from "./spaces.js";
import { groupState, hasPinnedGroups, openGroupPicker, openGroupRename, relay, updateGroups, dissolve } from "./groups.js";

// Closing a space's last tab would close the space. Open a fresh tab first, in the same
// folder, so the space stays: these are the commands that close a tab that way.
export function closeTabCommands(id) {
  const space = spaces().find(s => s.tabs.some(tab => tab.id === id));
  const close = { name: "tab.close", args: { id, confirmed: true } };
  if (!space || space.tabs.length > 1) return [close];
  const cwd = panes().find(p => p.tab === id && p.focused && p.cwd)?.cwd ?? panes().find(p => p.tab === id && p.cwd)?.cwd;
  return [{ name: "tab.new", args: { space: space.id, ...(cwd ? { folder: cwd } : {}) } }, close];
}
const runAll = commands => commands.forEach(c => run(c.name, c.args));

// The same for a pane: the last pane of the last tab closes the tab, and with it the space.
export function closePane(pane) {
  const p = panes().find(x => x.pane === pane) ?? panes().find(x => x.focused);
  if (!p) return;
  if (panes().filter(x => x.tab === p.tab).length > 1) { run("pane.close", { pane: p.pane }); return; }
  confirmTabClose(p.tab, p.title);
}

export function confirmTabClose(id, title) {
  const space = spaces().find(s => s.tabs.some(tab => tab.id === id));
  const tab = space?.tabs.find(tab => tab.id === id);
  if (!tab) return;
  // Only ask when something runs: a program other than the shell, or a sub-agent started from this tab.
  const own = panes().filter(p => p.tab === id && p.terminal);
  const addresses = new Set(own.map(p => p.terminal));
  const busy = own.some(p => !p.program?.shell) || terminals().some(x => x.parent && addresses.has(x.parent));
  const commands = closeTabCommands(id);
  if (!busy) { rememberTab(id).finally(() => runAll(commands)); return; }
  const label = title || (tab.named ? tab.name : `Tab ${tab.name}`);
  const detail = `Closing “${label}” ends any terminals and agents in this tab.`
    + (space.tabs.length === 1 ? " A new tab opens so the space stays." : "");
  rememberTab(id).finally(() => openOverlay({ mod: "daily-confirm", kind: "dialog", frame: "none", width: 444, height: 240,
    props: { title: "Close tab?", detail, command: commands.at(-1), commands } }));
}

export function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

// Icons this mod adds itself; the rest come from the shipped workspace-chrome set.
const OWN_ICONS = new Set(["history"]);
export function icon(name, size) {
  const folder = OWN_ICONS.has(name) ? "daily-side" : "workspace-chrome";
  return svg(`mods/${folder}/${name}.svg`).size(size).flex_none();
}

// The popup height for a menu, measured from the same item list the menu draws:
// 31px rows, 9px per separator, 5px padding top and bottom. `git` is "main", "linked" or null.
// Whether a space's folder is a git checkout: "main", "linked" (a worktree) or null.
export async function spaceGit(id) {
  const space = spaces().find(s => s.id === id);
  const cwd = space && place(space, panes());
  if (!cwd) return null;
  try {
    const on = space.machine;
    const [top, common] = await Promise.all([
      exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
      exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
    ]);
    if (top.code !== 0 || common.code !== 0) return null;
    return common.stdout.replace(/\n$/, "") === `${top.stdout.replace(/\n$/, "")}/.git` ? "main" : "linked";
  } catch { return null; }
}

export function menuHeight(options, git = null) {
  const stub = Object.assign(Object.create(SidebarMenu.prototype), { options, git, colors: false });
  const items = options.menu === "space" ? stub.spaceItems() : options.menu === "profile" ? stub.profileItems()
    : options.menu === "tab" ? stub.tabItems() : options.menu === "group" ? stub.groupItems() : options.menu === "more" ? stub.moreItems()
    : options.menu === "agent" ? stub.agentItems() : [];
  return items.reduce((h, item) => h + 31 + (item.separated ? 9 : 0), 10);
}

export class SidebarMenu {
  constructor(options, cx) {
    this.options = options;
    this.at = -1; // nothing highlighted until the keyboard moves; the pointer uses hover
    this.colors = false;
    this.focus = cx.focus_handle();
    this.focus.focus();
    if (options.menu === "tab" || options.menu === "group" || options.menu === "more" || options.menu === "profile" || options.menu === "agent") return;
    if (options.menu !== "space") {
      this.scroll = ScrollHandle.new();
      cx.spawn(async cx => {
        try { this.coreMachines = await coreMachines(); cx.notify(); } catch {}
      });
      return;
    }
    // The opener sized the popup for this git state, so the rows never change after it opens.
    this.git = options.git ?? null;
  }

  machines() {
    const close = () => closeOverlay(props().overlay);
    const active = spaces().find(s => s.active)?.machine ?? null;
    const next = machinesFromSpaces();
    const names = new Set([...machines(), ...(this.coreMachines ?? [])].map(m => m.name).filter(Boolean));
    for (const remote of [...names].sort()) {
      if (!next.has(remote)) next.set(remote, null);
    }
    return [
      ...[...next].map(([name, space]) => ({
        label: name ?? "This computer", icon: name ? "server" : "monitor", checked: name === active,
        action: () => {
          close();
          if (space) run("space.select", { id: space.id });
          else run("space.new", { machine: name ?? "" });
        },
      })),
      { label: "Add machine", icon: "plus", action: () => { close(); run("mod.open", { name: "machine-add" }); } },
      { label: "Manage machines", icon: "settings", action: () => { close(); run("app.settings", { section: "machines" }); } },
    ];
  }

  openProfiles(options = {}) {
    closeOverlay(props().overlay);
    openOverlay({mod: "daily-side", ...(options.moveSpace ? { kind: "dialog" } : { kind: "window", key: "daily-profiles" }), frame: "none", width: options.moveSpace ? 420 : 884, height: options.moveSpace ? 510 : 696,
      props: {profileView: "settings", ...options}});
  }
  spaceItems() {
    const { space: id } = this.options;
    const command = (label, icon, name) => ({ label, icon, hint: formatShortcut(keys().find(b => b.section === "global"
      && (b.action === name || b.action === `${name}:${id}`))?.keys, window()?.platform === "macos"), action: () => {
      closeOverlay(props().overlay);
      run(name, { id });
    } });
    const worktree = (label, action) => ({ label, icon: "git-branch", action: () => {
      closeOverlay(props().overlay);
      openOverlay({ mod: action === "remove" ? "worktree" : "daily-worktree", kind: "dialog",
        ...(action === "remove" ? {} : { frame: "none" }),
        ...(action === "new" ? { width: 564, height: 574 } : action === "open" ? { width: 624, height: 556 } : { width: 440, height: 260 }),
        props: { space: id, action } });
    } });
    return [
      command("Rename", "square-pen", "space.rename"),
      ...(this.git ? [worktree("New worktree", "new"), worktree("Open worktree", "open")] : []),
      ...(this.git === "linked" ? [worktree("Remove worktree", "remove")] : []),
      { label: "Color", icon: "circle-check", action: () => { this.colors = !this.colors; this.colorAt = -1; } },
      { label: "Theme…", icon: "circle-check", action: () => {
        closeOverlay(props().overlay);
        openOverlay({ mod: "daily-side", kind: "window", key: "daily-space-theme", frame: "none", width: 704, height: 596, props: { profileView: "space-theme", space: id } });
      } },
      ...(flag("boards") ? [{ label: "Boards settings…", icon: "layers", action: () => {
        closeOverlay(props().overlay);
        openOverlay({ mod: "daily-boards", kind: "dialog", frame: "none", width: 500, height: 580, props: { view: "sources", space: id } });
      } }] : []),
      ...(profiles().length > 1 ? [{ label: "Move to profile…", icon: "layers", action: () => this.openProfiles({moveSpace: id}) }] : []),
      { ...command("Close", "x", "space.close"), separated: true, ...(hasPinnedGroups(id) ? { action: () => {
        closeOverlay(props().overlay);
        openOverlay({ mod: "daily-confirm", kind: "dialog", frame: "none", width: 444, height: 240,
          props: { title: "Close space?", detail: "Closing it ends every terminal and agent in it. This space has pinned groups; they'll be removed.",
            command: { name: "space.close", args: { id, confirmed: true } } } });
      } } : {}) },
    ];
  }

  // An agent tile's menu in the Agents section. Closing asks first: it ends the agent.
  agentItems() {
    const { terminal, pinned, title } = this.options;
    const done = (fn) => () => { closeOverlay(props().overlay); fn(); };
    return [
      { label: "Go to agent", icon: "chevron-right", action: done(() => run("agent.focus", { terminal })) },
      { label: pinned ? "Unpin" : "Pin to top", icon: pinned ? "pin-off" : "pin", action: done(() => run("terminal.pin", { terminal, pinned: !pinned })) },
      { label: "Close agent…", icon: "x", separated: true, action: done(() => openOverlay({ mod: "daily-confirm", kind: "dialog", frame: "none", width: 444, height: 240,
        props: { title: `Close ${title ?? "agent"}?`, detail: "This ends the agent and any helpers it started. Its pane closes.",
          command: { name: "terminal.kill", args: { terminal } } } })) },
    ];
  }

  // A tab's menu in the Arc sidebar: pins live in shared state `tabs.pinned`.
  tabItems() {
    const { tab: id } = this.options;
    const pinned = (shared("tabs.pinned") ?? []).includes(id);
    const space = spaces().find(s => s.tabs.some(t => t.id === id))?.id, grouped = space && Boolean(groupState(space).members[id]);
    const done = (fn) => () => { closeOverlay(props().overlay); fn(); };
    return [
      { label: pinned ? "Unpin" : "Pin", icon: pinned ? "pin-off" : "pin", action: done(() => {
        const now = (shared("tabs.pinned") ?? []).filter(x => x !== id);
        setShared("tabs.pinned", pinned ? now : [...now, id]);
      }) },
      { label: "Rename", icon: "square-pen", action: done(() => run("tab.rename", { id })) },
      ...(space ? [
        { label: "Move to group…", icon: "layers", separated: true, action: done(() => openGroupPicker(space, id, this.options.title ?? "Tab")) },
        ...(grouped ? [{ label: "Remove from group", icon: "minus", action: done(() => updateGroups(space, s => { delete s.members[id]; return dissolve(s); }, "Removed from group")) }] : []),
      ] : []),
      { label: "Close", icon: "x", separated: true, action: done(() => confirmTabClose(id)) },
    ];
  }

  // A group heading's menu. The opener passes what it knows: { space, key, kind, label, pinned, folded, count, missing }.
  groupItems() {
    const o = this.options, done = (fn) => () => { closeOverlay(props().overlay); fn(); };
    if (o.missing) return [
      ...(o.branchGone ? [] : [{ label: "Recreate worktree", icon: "git-branch", action: done(() => relay("recreate", { space: o.space, key: o.key })) }]),
      { label: "Unpin and remove", icon: "pin-off", action: done(() => relay("pin", { space: o.space, key: o.key, pinned: false })) },
    ];
    return [
      { label: o.pinned ? "Unpin group" : "Pin group", icon: o.pinned ? "pin-off" : "pin", action: done(() => relay("pin", { space: o.space, key: o.key, pinned: !o.pinned })) },
      ...(o.count ? [{ label: o.folded ? "Expand" : "Collapse", icon: o.folded ? "chevron-down" : "chevron-right", action: done(() => relay("fold", { space: o.space, key: o.key })) }] : []),
      { label: "New tab in group", icon: "plus", action: done(() => relay("new-in", { space: o.space, key: o.key })) },
      ...(o.kind === "user" ? [
        { label: "Rename", icon: "square-pen", separated: true, action: done(() => openGroupRename(o.space, o.key.slice(2), o.label)) },
        { label: "Ungroup", icon: "x", action: done(() => updateGroups(o.space, s => { const g = o.key.slice(2); for (const [tab, id] of Object.entries(s.members)) if (id === g) delete s.members[tab]; delete s.groups[g]; return s; }, `Ungrouped “${o.label}”`)) },
      ] : []),
    ];
  }

  // A profile's menu in the footer carousel (right-click a mark).
  profileItems() {
    const list = profiles(), i = list.findIndex(p => p.id === this.options.profile), p = list[i];
    if (!p) return [];
    const done = (action) => () => { closeOverlay(props().overlay); action(); };
    return [
      ...(p.id !== activeProfile() ? [{ label: `Switch to ${p.name}`, icon: "check", hint: i < 9 ? `⌃⌘${i + 1}` : "", action: done(() => setProfile(p.id)) }] : []),
      { label: "Edit profile…", icon: "square-pen", action: () => this.openProfiles({ profile: p.id }) },
      ...(i > 0 ? [{ label: "Move left", icon: "chevron-left", action: done(() => reorderProfile(p.id, -1)) }] : []),
      ...(i < list.length - 1 ? [{ label: "Move right", icon: "chevron-right", action: done(() => reorderProfile(p.id, 1)) }] : []),
      { label: "New profile…", icon: "plus", separated: true, action: () => { const n = addProfile(); this.openProfiles({ profile: n.id }); } },
      { label: "Manage profiles…", icon: "settings", action: () => this.openProfiles({ profile: p.id }) },
    ];
  }

  moreItems() {
    const panel = findNode(layout(), "skillshare-panel");
    const done = (action) => () => { closeOverlay(props().overlay); action(); };
    const extra = panels().filter(p => (this.options.panels ?? []).includes(p.id));
    return [
      ...extra.map(p => ({ label: `${p.label}  ${p.key}`, icon: p.glyph, checked: panelOpen(p.id), action: done(() => togglePanel(p.id)) })),
      ...(panel ? [{ label: "Skillshare", icon: "skillshare", checked: !panel.hidden, action: done(() => run("layout.toggle", { id: "skillshare-panel" })) }] : []),
      { label: "Profiles…", icon: "layers", separated: extra.length > 0 || Boolean(panel), action: () => this.openProfiles() },
      { label: "Command palette  ⇧⌘P", icon: "search", action: done(() => run("app.palette")) },
      { label: "Keyboard shortcuts  ⌘/", icon: "square", action: done(() => run("app.help")) },
      { label: "Settings", icon: "settings", action: done(() => run("app.settings")) },
    ];
  }

  chooseColor(token) {
    const id = this.options.space;
    if (spaces().some(s => s.id === id)) setShared("space.colors", { ...(shared("space.colors") ?? {}), [id]: token });
    closeOverlay(props().overlay);
  }

  render(t) {
    const menu = this.options.menu === "space" ? this.spaceItems() : this.options.menu === "tab" ? this.tabItems() : this.options.menu === "group" ? this.groupItems() : this.options.menu === "more" ? this.moreItems() : this.options.menu === "profile" ? this.profileItems() : this.options.menu === "agent" ? this.agentItems() : this.machines();
    const selected = shared("space.colors")?.[this.options.space] ?? DEFAULT_COLOR;
    return v_flex().id("sheet-side-menu").track_focus(this.focus).w_full().min_h(0).p(5).bg(t.popover).text_size(13)
      // The popup is sized to its rows; the color swatches scroll instead of spilling over the border.
      .when(this.colors, el => el.size_full().overflow_y_scroll())
      .when(Boolean(this.scroll) && menu.length > 9, el => el.h(300).overflow_y_scrollbar().mode("hover").track_scroll(this.scroll))
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (this.colors) { this.colors = false; this.colorAt = -1; }
          else closeOverlay(props().overlay);
        } else if (e.key === "up" || e.key === "down") {
          this.colorAt = -1;
          this.at = this.at < 0 ? (e.key === "down" ? 0 : menu.length - 1) : (this.at + (e.key === "down" ? 1 : menu.length - 1)) % menu.length;
          this.scroll?.scroll_to_item(this.at);
        } else if (this.colors && (e.key === "left" || e.key === "right")) {
          const count = PALETTE.length;
          this.colorAt = this.colorAt < 0 ? (e.key === "right" ? 0 : count - 1)
            : (this.colorAt + (e.key === "right" ? 1 : count - 1)) % count;
        } else if (e.key === "enter") {
          if (this.colors && this.colorAt >= 0) this.chooseColor(PALETTE[this.colorAt][0]);
          else menu[this.at]?.action();
        } else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(menu.flatMap((item, i) => {
        const color = item.label === "Color";
        const row = h_flex().id(`menu-item-${i}`).h(31).px(8).gap(8).rounded(8).items_center().flex_none()
          .text_color(t.foreground).when(i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
          .on_click((_e, cx) => {
            item.action();
            cx.notify();
          })
          .child(item.icon === "skillshare" ? image("mods/skillshare/mark.svg").size(14).flex_none() : icon(item.icon, 14).text_color(t.muted))
          .child(div().flex_1().truncate().child(item.label))
          .when(Boolean(item.hint), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(item.hint)))
          .when(item.checked, el => el.child(icon("check", 14)))
          .when(color, el => el.child(icon(`chevron-${this.colors ? "down" : "right"}`, 11).text_color(t.dim)));
        if (item.separated) return [v_flex().flex_none().child(div().mx(7).my(4).h(1).bg(t.border)).child(row)];
        if (!color || !this.colors) return [row];
        return [row, h_flex().h(33).px(6).gap(4).items_center().children(PALETTE.map(([token, name], j) =>
          h_flex().id(`swatch-${token}`).size(28).items_center().justify_center().rounded(6)
            .tooltip(name).cursor_pointer().hover(s => s.bg(t.hover))
            .when(j === this.colorAt, el => el.bg(t.selected))
            .on_click(() => this.chooseColor(token))
            .child(h_flex().size(16).items_center().justify_center().rounded(4).bg(markFill(t, token))
              .when(token === selected, el => el.child(icon("check", 11).text_color(t.chrome))))))];
      }));
  }
}

function machinesFromSpaces() {
  const result = new Map([[null, null]]);
  for (const space of spaces()) {
    const name = space.machine ?? null;
    if (!result.get(name) || space.active) result.set(name, space);
  }
  return result;
}
