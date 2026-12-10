import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { closeOverlay, exec, keys, layout, machines, openOverlay, panes, props, run, setShared, shared, spaces, terminals, window } from "herdr";
import { findNode } from "./sidebar.js";
import { activeProfile, addProfile, profiles, reorderProfile, setProfile } from "./profile.js";
import { coreMachines, DEFAULT_COLOR, PALETTE, markFill, place } from "./spaces.js";

export function confirmTabClose(id, title) {
  const space = spaces().find(s => s.tabs.some(tab => tab.id === id));
  const tab = space?.tabs.find(tab => tab.id === id);
  if (!tab) return;
  // Only ask when something runs: a program other than the shell, or a sub-agent started from this tab.
  const own = panes().filter(p => p.tab === id && p.terminal);
  const addresses = new Set(own.map(p => p.terminal));
  const busy = own.some(p => !p.program?.shell) || terminals().some(x => x.parent && addresses.has(x.parent));
  if (!busy) { run("tab.close", { id, confirmed: true }); return; }
  const label = title || (tab.named ? tab.name : `Tab ${tab.name}`);
  const detail = `Closing “${label}” ends any terminals and agents in this tab.`
    + (space.tabs.length === 1 ? " This also closes the space." : "");
  openOverlay({ mod: "daily-confirm", kind: "dialog", frame: "none", width: 444, height: 240,
    props: { title: "Close tab?", detail, command: { name: "tab.close", args: { id, confirmed: true } } } });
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

export function icon(name, size) {
  return svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();
}

export class SidebarMenu {
  constructor(options, cx) {
    this.options = options;
    this.at = -1; // nothing highlighted until the keyboard moves; the pointer uses hover
    this.colors = false;
    this.focus = cx.focus_handle();
    this.focus.focus();
    if (options.menu === "tab" || options.menu === "more" || options.menu === "profile") return;
    if (options.menu !== "space") {
      this.scroll = ScrollHandle.new();
      cx.spawn(async cx => {
        try { this.coreMachines = await coreMachines(); cx.notify(); } catch {}
      });
      return;
    }
    const space = spaces().find(s => s.id === options.space);
    const cwd = space && place(space, panes());
    if (!cwd) return;
    cx.spawn(async cx => {
      try {
        const on = space.machine;
        const [top, common] = await Promise.all([
          exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
          exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
        ]);
        if (top.code === 0 && common.code === 0) {
          this.git = common.stdout.replace(/\n$/, "") === `${top.stdout.replace(/\n$/, "")}/.git` ? "main" : "linked";
          cx.notify();
        }
      } catch {}
    });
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
      { label: "Boards settings…", icon: "layers", action: () => {
        closeOverlay(props().overlay);
        openOverlay({ mod: "daily-side", kind: "dialog", frame: "none", width: 460, height: 400, props: { profileView: "space-boards", space: id } });
      } },
      ...(profiles().length > 1 ? [{ label: "Move to profile…", icon: "layers", action: () => this.openProfiles({moveSpace: id}) }] : []),
      { ...command("Close", "x", "space.close"), separated: true },
    ];
  }

  // A tab's menu in the Arc sidebar: pins live in shared state `tabs.pinned`.
  tabItems() {
    const { tab: id } = this.options;
    const pinned = (shared("tabs.pinned") ?? []).includes(id);
    const done = (fn) => () => { closeOverlay(props().overlay); fn(); };
    return [
      { label: pinned ? "Unpin" : "Pin", icon: pinned ? "pin-off" : "pin", action: done(() => {
        const now = (shared("tabs.pinned") ?? []).filter(x => x !== id);
        setShared("tabs.pinned", pinned ? now : [...now, id]);
      }) },
      { label: "Rename", icon: "square-pen", action: done(() => run("tab.rename", { id })) },
      { label: "Close", icon: "x", separated: true, action: done(() => confirmTabClose(id)) },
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
    return [
      ...(panel ? [{ label: "Skillshare", icon: "skillshare", checked: !panel.hidden, action: done(() => run("layout.toggle", { id: "skillshare-panel" })) }] : []),
      { label: "Profiles…", icon: "layers", action: () => this.openProfiles() },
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
    const menu = this.options.menu === "space" ? this.spaceItems() : this.options.menu === "tab" ? this.tabItems() : this.options.menu === "more" ? this.moreItems() : this.options.menu === "profile" ? this.profileItems() : this.machines();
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
