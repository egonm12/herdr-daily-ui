// Worktree dialog: { space, action: "new" | "open" | "remove" } or
// { folder, machine } for a repo without a space; optional { branch, tab, argv }.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, Popup, ScrollHandle } from "gpui-base";
import { run, props, closeOverlay, theme, spaces, panes, terminals, exec, home, appHome, readTextFile, checking, keys, nextCommand } from "herdr";

// Where a space is now: its first terminal's live folder, else where it was made.
function place(s, all = panes()) {
  if (!s) return null;
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return all.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder || null;
}

// The mod owns this preference; paths belong to the space's machine, not the app.
async function root(userHome) {
  const raw = await readTextFile(`${appHome()}/settings.json`);
  const directory = (raw === null ? {} : JSON.parse(raw))?.worktrees?.directory ?? "~/.herdr/worktrees";
  if (typeof directory !== "string" || !directory.trim()) throw new Error("worktrees.directory must be a non-empty path.");
  let path = directory.replace(/\\/g, "/");
  if (path === "~" || path.startsWith("~/")) path = userHome.replace(/\\/g, "/").replace(/\/$/, "") + path.slice(1);
  if (!path.startsWith("/") && !/^[A-Za-z]:\//.test(path)) throw new Error("worktrees.directory must be an absolute path or start with ~/.");
  return path.replace(/\/+$/, "");
}
// Home as ~ (git says C:/Users/x where Windows says C:\Users\x).
const tilde = (path, userHome) => {
  const [p, h] = [path, userHome].map((s) => s.replace(/\\/g, "/"));
  return p.startsWith(h) ? `~${p.slice(h.length)}` : path;
};
const slug = (branch) => {
  const normalized = branch.normalize("NFC");
  const name = normalized.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "");
  if (name) return name;
  // Hash the original name so symbol-only branches do not share a folder.
  let hash = 2166136261;
  for (const char of normalized) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return `branch-${(hash >>> 0).toString(16).padStart(8, "0")}`;
};
const ago = (s) => {
  const d = Date.now() / 1000 - s;
  return d < 3600 ? `${Math.max(1, Math.round(d / 60))}m` : d < 86400 ? `${Math.round(d / 3600)}h` : d < 86400 * 60 ? `${Math.round(d / 86400)}d` : `${Math.round(d / 86400 / 30)}mo`;
};

// Every checkout of a repo (`git worktree list`), the main one first, then
// the most recently committed: { path, branch, main, at }.
async function checkouts(repo, on) {
  const [list, refs] = await Promise.all([
    git(repo.main, ["worktree", "list", "--porcelain"], on),
    git(repo.main, ["for-each-ref", "--format=%(refname:short)%09%(committerdate:unix)", "refs/heads"], on),
  ]);
  if (!list.ok) throw new Error(list.err || "git worktree list failed.");
  const when = new Map(refs.out.split("\n").map((l) => l.split("\t")).map(([b, at]) => [b, Number(at) || 0]));
  const out = [];
  for (const block of list.out.split(/\n\n+/)) {
    const lines = block.split("\n");
    const path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    if (!path || lines.some((l) => l === "bare" || l.startsWith("prunable"))) continue;
    const branch = lines.find((l) => l.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, "") ?? null;
    out.push({ path, branch, main: out.length === 0, at: branch ? (when.get(branch) ?? 0) : 0 });
  }
  return out.sort((a, b) => b.main - a.main || b.at - a.at);
}

// The space showing a checkout: its first terminal is in it (the deepest checkout wins).
function spaceOf(path, all, on, spaceList, paneList) {
  const inside = (p, dir) => p === dir || p.startsWith(dir + "/");
  return spaceList.find((s) => (s.machine ?? null) === (on ?? null) && (() => {
    const at = place(s, paneList)?.replace(/\\/g, "/");
    if (!at || !inside(at, path)) return false;
    return !all.some((c) => c.path !== path && c.path.length > path.length && inside(at, c.path));
  })());
}

async function git(cwd, args, on, timeout) {
  const r = await exec("git", args, { cwd, on, ...(timeout === undefined ? {} : { timeout }) });
  return { ok: r.code === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? r.stdout ?? "").trim() };
}

// The submodule repos git keeps for a checkout (nested ones too, checked out
// or not): { name, dir, pinned }. `config` is the args that read its
// .gitmodules; `pinned` is the commit its parent records ("" if none).
async function modules(gitDir, config, on, out = [], parent = "") {
  const keys = await git(gitDir, ["--git-dir", gitDir, "config", ...config, "-z", "--get-regexp", "^submodule\\..*\\.path$"], on);
  if (!keys.ok) return out; // no .gitmodules, or no submodules in it
  // -z: "key\nvalue" records ended by NUL, so names and paths may hold spaces.
  for (const record of keys.out.split("\0").filter(Boolean)) {
    const at = record.indexOf("\n");
    const name = record.slice("submodule.".length, at - ".path".length);
    const dir = `${gitDir}/modules/${name}`;
    if (!(await git(gitDir, ["--git-dir", dir, "rev-parse", "--git-dir"], on)).ok) continue; // never checked out
    const pinned = await git(gitDir, ["--git-dir", gitDir, "rev-parse", `HEAD:${record.slice(at + 1)}`], on);
    // Names are only unique within their parent: nested ones carry its name.
    out.push({ name: parent + name, dir, pinned: pinned.ok ? pinned.out : "" });
    if ((await git(gitDir, ["--git-dir", dir, "cat-file", "-e", "HEAD:.gitmodules"], on)).ok) await modules(dir, ["--blob", "HEAD:.gitmodules"], on, out, `${parent + name}/`);
  }
  return out;
}

// The worktree's submodules, and the names of those with commits that exist
// nowhere else: not on a remote, and not the commit the parent pins (git
// fetches that by hash, so it is often on no remote branch here).
async function submodules(top, on) {
  const gitDir = await git(top, ["rev-parse", "--absolute-git-dir"], on);
  if (!gitDir.ok) throw new Error(gitDir.err || "git rev-parse failed.");
  const mods = await modules(gitDir.out, ["--file", `${top}/.gitmodules`], on);
  const unpushed = [];
  for (const m of mods) {
    const local = await git(gitDir.out, ["--git-dir", m.dir, "rev-list", "-n1", "--all", "--not", "--remotes", ...(m.pinned ? [m.pinned] : [])], on);
    if (!local.ok) throw new Error(local.err || `Couldn't check submodule ${m.name}.`);
    if (local.out) unpushed.push(m.name);
  }
  return { mods, unpushed };
}

// The repo a folder belongs to: its main checkout and name, and whether
// the folder is itself a linked worktree. null outside git.
async function repoOf(folder, on) {
  const [top, common] = await Promise.all([
    git(folder, ["rev-parse", "--show-toplevel"], on),
    git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"], on),
  ]);
  if (!top.ok) {
    if (/^fatal: not a git repository\b/i.test(top.err)) return null;
    throw new Error(top.err || "git rev-parse --show-toplevel failed.");
  }
  if (!common.ok) throw new Error(common.err || "git rev-parse --git-common-dir failed.");
  const main = common.out.endsWith("/.git") ? common.out.slice(0, -5) : common.out;
  // A bare repo hidden beside its worktrees (<project>/.bare) is named after its project.
  const parts = main.split("/"), name = parts.at(-1) === ".bare" ? parts.at(-2) : parts.at(-1);
  return { top: top.out, main, name, linked: main !== top.out };
}

export default class Worktree extends View {
  init(_props, cx) {
    this.on = this.space()?.machine;
    this.userHome = this.on ? null : home();
    this.opening = props()?.action === "open";
    this.text = props()?.branch ?? "";
    this.list = undefined; // open: the checkouts, once read
    this.at = 0;
    this.input = InputState.new({ value: this.text, placeholder: this.opening ? "filter worktrees" : "branch name" });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); if (!this.opening) { this.picker = "branch"; this.pickerIndex = 0; } this.error = ""; this.at = 0; cx.notify(); });
    this.input.on("submit", (_e, cx) => { if (this.picker === "branch") this.choosePicker(cx); else this.go(cx); });
    this.base = "";
    this.baseInput = InputState.new({ value: "", placeholder: "Current checkout (HEAD)" });
    this.baseInput.on("change", (_e, cx) => { this.base = this.baseInput.value(); this.picker = "base"; this.pickerIndex = 0; this.error = ""; cx.notify(); });
    this.baseInput.on("submit", (_e, cx) => { if (this.picker === "base") this.choosePicker(cx); else this.go(cx); });
    this.pickerScroll = { branch: ScrollHandle.new(), base: ScrollHandle.new() };
    this.pickerIndex = 0;
    this.baseInput.on("focus", (_e, cx) => { this.baseFocused = true; cx.notify(); });
    this.baseInput.on("blur", (_e, cx) => { this.baseFocused = false; cx.notify(); });
    this.inputFocused = true;
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.handle = cx.focus_handle();
    this.handle.focus(); // the root is mounted from the first frame: keep the keyboard here while loading
    if (props()?.action !== "remove") this.input.focus();
    this.busy = false;
    this.error = "";
    if (!checking() && !this.opening && props()?.action !== "remove") {
      this.bindPickerKeys(cx);
      cx.timer.every(1000, cx => this.bindPickerKeys(cx));
      cx.spawn(async cx => {
        for (;;) {
          const command = await nextCommand();
          if (command === "picker-down" || command === "picker-up") {
            const kind = this.baseFocused ? "base" : this.inputFocused ? "branch" : null;
            if (kind) this.pickerKey(kind, { key: command === "picker-down" ? "down" : "up" }, cx);
          }
        }
      });
    }
    this.repo = undefined; // undefined: looking, null: not in git
    this.dirty = false;
    this.unpushed = [];
    cx.spawn(async (cx) => {
      try {
        if (this.on) {
          let result;
          try { result = await exec("sh", ["-c", 'printf %s "$HOME"'], { on: this.on }); } catch {}
          if (!result || result.code !== 0 || !result.stdout.trim()) result = await exec("powershell.exe", ["-NoProfile", "-Command", "[Console]::Write($HOME)"], { on: this.on });
          if (result.code !== 0 || !result.stdout.trim()) throw new Error("Could not find the remote home folder.");
          this.userHome = result.stdout.trim().replace(/\\/g, "/");
        }
        if (!this.opening && props()?.action !== "remove") this.root = await root(this.userHome);
        this.folder = props()?.folder || place(this.space()) || this.userHome;
        // The repo is set last: Enter does nothing until the warnings it consents to are known.
        const repo = await repoOf(this.folder, this.on);
        if (repo && props().action === "remove") {
          this.dirty = (await git(repo.top, ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain"], this.on)).out !== "";
          this.unpushed = (await submodules(repo.top, this.on)).unpushed;
        }
        if (repo && this.opening) this.list = await checkouts(repo, this.on);
        if (repo && !this.opening && props().action !== "remove") {
          const branches = await git(repo.top, ["for-each-ref", "--format=%(refname:short)", "--sort=-committerdate", "refs/heads"], this.on);
          this.branches = branches.ok ? branches.out.split("\n").filter(Boolean) : [];
          // Fetch in the background, then add remote-only branches to the list.
          cx.spawn(async (cx) => {
            this.fetching = true;
            cx.notify();
            await git(repo.top, ["fetch", "--all", "--prune", "--quiet"], this.on, 60_000).catch(() => {});
            const r = await git(repo.top, ["for-each-ref", "--format=%(refname:lstrip=3)", "--sort=-committerdate", "refs/remotes"], this.on);
            const local = new Set(this.branches);
            const remote = r.ok ? r.out.split("\n").filter((b) => b && b !== "HEAD" && !local.has(b)) : [];
            this.branches = [...this.branches, ...new Set(remote)];
            this.fetching = false;
            cx.notify();
          });
        }
        this.repo = repo;
        cx.notify();
        // The list (and with it the filter input) only mounts once loading is
        // done, so the keyboard must move there now — a focus call made while
        // loading lands on nothing and the dialog stays keyboard-dead.
        this.handle.focus();
        if (props().action !== "remove") cx.timer.after(100, () => this.input.focus());
        if (props().branch) await this.work(cx);
      } catch (error) { this.repo = null; this.error = String(error); cx.notify(); }
    });
  }

  space() {
    const p = props() ?? {};
    return spaces().find((s) => s.id === p.space) ?? (p.folder ? { folder: p.folder, machine: p.machine ?? null, name: "" } : undefined);
  }

  close() {
    closeOverlay(props().overlay);
  }

  go(cx) {
    if (this.busy || !this.repo) return;
    cx.spawn(async (cx) => this.work(cx));
  }

  async work(cx) {
    const remove = props()?.action === "remove";
    if (this.busy || !this.repo || (remove && !this.repo.linked)) return;
    this.busy = true;
    this.error = "";
    cx.notify();
    try { this.error = remove ? await this.remove(cx) : await this.create(cx); }
    catch (error) { this.error = String(error); }
    this.busy = false;
    if (!this.error) this.close();
    cx.notify();
  }

  async create(cx) {
    const branch = this.text.trim();
    if (!branch) return "Enter a branch name to continue.";
    const path = `${this.root}/${this.repo.name}/${slug(branch)}`;
    this.progress = "Checking whether the branch exists…";
    cx.notify();
    const exists = (await git(this.repo.main, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], this.on)).ok;
    // A branch only on a remote: check it out tracking that remote branch.
    let tracking = null;
    if (!exists) {
      const r = await git(this.repo.main, ["for-each-ref", "--format=%(refname:short)", `refs/remotes/*/${branch}`], this.on);
      const refs = r.ok ? r.out.split("\n").filter(Boolean) : [];
      tracking = refs.find((x) => x.startsWith("origin/")) ?? refs[0] ?? null;
    }
    const base = this.base.trim() || "HEAD";
    if (!exists && !tracking) {
      this.progress = "Checking the starting point…";
      cx.notify();
      const valid = await git(this.repo.top, ["rev-parse", "--verify", "--end-of-options", `${base}^{commit}`], this.on);
      if (!valid.ok) return `Starting point not found: ${base}. Enter a branch, tag or commit that exists locally.`;
    }
    const add = exists ? ["worktree", "add", path, branch]
      : tracking ? ["worktree", "add", "--track", "-b", branch, path, tracking]
      : ["worktree", "add", "-b", branch, path, base];
    this.progress = exists ? "Checking out the existing branch…" : "Creating the branch and checking out files…";
    cx.notify();
    const r = await git(this.repo.top, add, this.on, 600_000);
    if (!r.ok) return r.err || "git worktree add failed.";
    const p = props();
    const space = spaces().find(s => s.id === p.space);
    this.progress = space ? "Opening a tab in this space…" : "Opening the new space…";
    cx.notify();
    if (space) run("tab.new", { space: space.id, folder: path, ...(p.tab ? { name: p.tab } : {}), ...(p.argv ? { argv: p.argv } : {}) });
    else run("space.new", { folder: path, machine: this.on ?? "", ...(p.tab ? { tab: p.tab } : {}), ...(p.argv ? { argv: p.argv } : {}) });
    return "";
  }

  shown() {
    const f = this.text.trim().toLowerCase();
    return (this.list ?? []).filter((c) => !f || `${c.branch ?? ""} ${c.path}`.toLowerCase().includes(f));
  }

  open(c) {
    if (!c) return;
    const space = spaces().find(s => s.id === props()?.space);
    const allPanes = panes();
    this.close();
    if (space) {
      const existing = space.tabs.find(tab => allPanes.some(p => p.tab === tab.id && p.cwd && spaceOf(c.path, this.list, this.on, [space], [p])));
      if (existing) run("tab.select", { id: existing.id });
      else run("tab.new", { space: space.id, folder: c.path });
      return;
    }
    const s = spaceOf(c.path, this.list, this.on, spaces(), allPanes);
    if (s) run("space.select", { id: s.id });
    else run("space.new", { folder: c.path, machine: this.on ?? "" });
  }

  async remove(cx) {
    const s = this.space();
    const status = await git(this.repo.top, ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain"], this.on);
    if (!status.ok) return status.err || "git status failed.";
    // git refuses a worktree with submodules unless forced, because their
    // history goes with it. The popup already showed what's at risk; only
    // risk that appeared since it opened gets one more warning.
    const { mods, unpushed } = await submodules(this.repo.top, this.on);
    const changed = (status.out && !this.dirty) || unpushed.some((name) => !this.unpushed.includes(name));
    this.dirty ||= status.out !== "";
    this.unpushed = [...new Set([...this.unpushed, ...unpushed])];
    if (changed) return "It changed since this opened. Enter again removes it anyway.";
    const list = await git(this.repo.main, ["-c", "core.quotePath=false", "worktree", "list", "--porcelain"], this.on);
    if (!list.ok) return list.err || "git worktree list failed.";
    const checkout = list.out.split(/\n\n+/).map((record) => record.split("\n"))
      .find(([path]) => path === `worktree ${this.repo.top}`);
    const lock = checkout?.find((field) => field === "locked" || field.startsWith("locked "));
    if (lock) return lock === "locked" ? "This worktree is locked." : `This worktree is locked: ${lock.slice(7)}`;

    if (s?.id) {
      const tabs = new Set(s.tabs.map((tab) => tab.id));
      this.closingTerminals = new Set(panes().filter((p) => p.terminal && tabs.has(p.tab)).map((p) => p.terminal));
      run("space.close", { id: s.id, confirmed: true });
    }
    // Closing the space queues the kills. Wait for its programs to stop writing.
    const deadline = Date.now() + 10_000;
    while (this.closingTerminals?.size && terminals().some((t) => t.state === "live" && this.closingTerminals.has(t.address))) {
      if (Date.now() >= deadline) return "The space's terminals haven't stopped yet. Press Enter to check again.";
      await cx.sleep(50);
    }
    const force = this.dirty || mods.length > 0;
    const r = await git(this.repo.main, ["worktree", "remove", ...(force ? ["--force"] : []), this.repo.top], this.on, 600_000);
    if (!r.ok) return r.err || "git worktree remove failed.";
    return "";
  }

  bindPickerKeys(cx) {
    const signature = JSON.stringify(keys());
    if (signature === this.pickerBindings) return;
    cx.bind_keys([
      { keystroke: "down", action: "daily-worktree.picker-down", context: "mod == daily-worktree > Input" },
      { keystroke: "up", action: "daily-worktree.picker-up", context: "mod == daily-worktree > Input" },
    ]);
    this.pickerBindings = signature;
  }

  pickerMatches(kind) {
    const value = kind === "base" ? this.base : this.text;
    return (this.branches ?? []).filter(b => b.toLowerCase().includes(value.trim().toLowerCase()));
  }

  choosePicker(cx) {
    const kind = this.picker;
    const name = kind && this.pickerMatches(kind)[this.pickerIndex];
    if (name) {
      const state = kind === "base" ? this.baseInput : this.input;
      state.set_value(name);
      if (kind === "base") this.base = name; else this.text = name;
    }
    this.picker = null;
    this.error = "";
    cx.notify();
  }

  pickerKey(kind, e, cx) {
    if (e.key !== "down" && e.key !== "up") return;
    const matches = this.pickerMatches(kind);
    this.pickerIndex = this.picker === kind && matches.length
      ? (this.pickerIndex + (e.key === "down" ? 1 : matches.length - 1)) % matches.length : 0;
    this.picker = kind;
    this.pickerScroll[kind].scroll_to_item(this.pickerIndex);
    cx.notify();
  }

  key(e, cx) {
    if (e.key === "escape") { cx.stop_propagation(); if (this.picker) { this.picker = null; cx.notify(); } else if (!this.busy) this.close(); return; }
    if (this.opening) {
      const n = this.shown().length;
      if (e.key === "enter") this.open(this.shown()[this.at]);
      else if ((e.key === "down" || e.key === "up") && n) this.at = (this.at + (e.key === "down" ? 1 : n - 1)) % n;
      else return;
      cx.stop_propagation();
      return cx.notify();
    }
    if (e.key === "enter" && props()?.action === "remove") return this.go(cx);
  }

  renderOpen(t) {
    const r = this.repo;
    const rows = this.shown();
    const all = this.list ?? [];
    const spaceList = spaces();
    const paneList = panes();
    const row = (c, i) => {
      const on = i === this.at;
      const there = spaceOf(c.path, all, this.on, spaceList, paneList);
      return v_flex()
        .id(`wt-${i}`)
        .flex_none()
        .h(44)
        .px(10)
        .justify_center()
        .rounded(8)
        .cursor_pointer()
        .when(on, (el) => el.bg(t.selected))
        .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click(() => this.open(c))
        .child(
          h_flex()
            .gap(8)
            .items_center()
            .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(c.branch ?? "detached"))
            .when(c.main, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("main checkout")))
            .when(Boolean(there), (el) => el.child(div().flex_none().text_size(11).text_color(t.accent).child("open")))
            .when(!there && c.at > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(ago(c.at)))),
        )
        .child(div().truncate().text_size(11).text_color(t.dim).child(tilde(c.path, this.userHome ?? "")));
    };
    const count = rows.length === all.length ? `${all.length} checkouts` : `${rows.length}/${all.length} checkouts`;
    return div().size_full().p(32).child(v_flex()
      .id("worktree")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .child(h_flex().child(div().flex_1().font_semibold().text_color(t.foreground).child(`Open worktree${r ? ` of ${r.name}` : ""}`)).child(div().text_size(11).text_color(t.dim).child(r ? count : "")))
      .when(r === undefined || (r && this.list === undefined), (el) => el.child(div().text_color(t.muted).child("\u2026")))
      .when(r === null && !this.error, (el) => el.child(div().text_color(t.muted).child(`${this.folder ? tilde(this.folder, this.userHome ?? "") : "This folder"} is not in a git repository.`)))
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)))
      .when(Boolean(r && this.list), (el) =>
        el
          .child(Input.new(this.input).h(32).px(10).items_center().rounded(6).border(1).border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_color(t.foreground))
          .child(
            div()
              .relative()
              .flex_1()
              .min_h(0)
              .child(
                v_flex()
                  .id("wt-list")
                  .size_full()
                  .overflow_y_scroll()
                  .children(rows.map(row))
                  .when(rows.length === 0, (el) => el.child(div().p(10).text_color(t.dim).child("No matching worktrees."))),
              )
              .child(Scrollbar.vertical("wt-list").absolute().inset_0()),
          ),
      )
      .child(h_flex().justify_end().text_size(11).text_color(t.dim).child("↑↓ choose · Enter open · Esc close"))
      .min_h(0).rounded(12).border(1).border_color(t.border).shadow_lg().size_full());
  }

  renderCreate(t, r, blocked) {
    const branch = this.text.trim();
    const path = r && this.root ? `${tilde(this.root, this.userHome)}/${r.name}/${branch ? slug(branch) : "<branch>"}` : "";
    const button = (id, label, action, primary, disabled = false) => h_flex().id(id).h(32).px(13).items_center().justify_center().rounded(6)
      .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .when(!disabled, el => el.cursor_pointer().hover(s => s.bg(primary ? t.accent : t.hover)).on_click(action))
      .when(disabled, el => el.opacity(0.5)).child(label);
    const picker = (kind, state, value, focused) => {
      const matches = this.pickerMatches(kind);
      const expanded = this.picker === kind && !this.busy;
      const trigger = h_flex().id(`picker-trigger-${kind}`).w_full().h(34).items_center().rounded(6).border(1).border_color(focused ? t.accent : t.input).bg(t.background)
        .on_mouse_down("left", (_e, cx) => { if (!this.busy && this.picker !== kind) { this.picker = kind; this.pickerIndex = 0; cx.notify(); } })
        .child(Input.new(state).flex_1().min_w(0).h(32).px(10).items_center().text_color(t.foreground).on_key_down((e, cx) => this.pickerKey(kind, e, cx)))
        .child(h_flex().id(`toggle-${kind}`).h(32).w(32).items_center().justify_center().text_color(t.muted).cursor_pointer().tooltip("Browse local branches")
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); this.picker = expanded ? null : kind; this.pickerIndex = 0; cx.notify(); }).child(svg("mods/workspace-chrome/chevron-down.svg").size(12)));
      return Popup.new(`picker-${kind}`, trigger).w_full().anchor("bottom_left")
        .when(expanded, el => el.content(v_flex().id(`branch-options-${kind}`).w(458).h(matches.length ? Math.min(matches.length * 30 + 2, 122) : 38).overflow_y_scrollbar().mode("hover").track_scroll(this.pickerScroll[kind]).rounded(6).border(1).border_color(t.border).bg(t.popover)
          .children(matches.map((name, i) => h_flex().id(`${kind}-option-${i}`).h(30).flex_none().px(10).items_center().text_color(t.foreground)
            .when(i === this.pickerIndex, el => el.bg(t.selected))
            .hover(s => s.bg(t.hover)).cursor_pointer().tooltip(name)
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { state.set_value(name); if (kind === "base") this.base = name; else this.text = name; this.error = ""; this.picker = null; cx.notify(); })
            .child(div().flex_1().min_w(0).truncate().child(name))))
          .when(!matches.length, list => list.child(div().px(10).py(8).text_size(11).text_color(t.muted).child(kind === "branch" ? (this.fetching ? "Fetching remote branches… " : "No matching branches. ") + "Type a name to create one." : "No matching local branches. You can type a tag or commit.")))));
    };
    return div().size_full().p(32).child(v_flex().id("worktree").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .size_full().p(20).gap(12).bg(t.popover).text_size(13)
      .child(div().text_size(16).font_semibold().text_color(t.foreground).child("New worktree"))
      .child(div().text_color(t.muted).child(r ? `Repository: ${r.name}` : r === undefined ? "Finding repository…" : "This folder is not in a Git repository."))
      .when(!blocked, el => el
        .child(v_flex().gap(4).child(div().font_semibold().text_color(t.foreground).child("Branch name"))
          .child(picker("branch", this.input, this.text, this.inputFocused)))
        .child(v_flex().gap(4).child(div().font_semibold().text_color(t.foreground).child("Start new branch from"))
          .child(picker("base", this.baseInput, this.base, this.baseFocused))
          .child(div().text_size(11).text_color(t.muted).child("Branch, tag or commit. Leave blank for the current checkout.")))
        .child(v_flex().gap(4).child(div().text_size(11).text_color(t.muted).child("Checkout folder"))
          .child(div().text_size(12).text_color(t.foreground).truncate().tooltip(path).child(path)))
        .child(div().text_size(11).text_color(t.muted).child("Enter an existing local branch to check it out. The starting point applies only to new branches. The worktree opens in a new tab in this space.")))
      .when(this.busy, el => el.child(h_flex().gap(8).items_center().text_color(t.accent)
        .child(div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90))
        .child(div().flex_1().child(this.progress || "Preparing…")))
        .child(div().text_size(11).text_color(t.muted).child("Git can take a while for large repositories. Output is available if Git reports an error.")))
      .when(Boolean(this.error), el => el.child(div().text_color(t.blocked).child(this.error)))
      .child(div().flex_1())
      .child(h_flex().gap(8).justify_end().items_center()
        .child(div().flex_1().min_w(0).text_size(11).text_color(t.muted).child(this.busy ? "Creating worktree…" : this.picker ? "↑↓ choose · Enter select · Esc close list" : blocked ? "Esc close" : "Enter create · Esc cancel"))
        .child(button("cancel-worktree", "Cancel", () => this.close(), false, this.busy))
        .child(button("create-worktree", this.busy ? "Creating…" : "Create worktree", (_e, cx) => this.go(cx), true, blocked || this.busy)))
      .min_h(0).rounded(12).border(1).border_color(t.border).shadow_lg().size_full());
  }

  render(cx) {
    const t = theme();
    if (this.opening) return this.renderOpen(t);
    const remove = props()?.action === "remove";
    const s = this.space();
    const r = this.repo;
    const title = remove ? `Remove worktree ${s?.name ?? ""}?` : `New worktree${r ? ` of ${r.name}` : ""}`;
    const detail =
      r === undefined
        ? "…"
        : r === null
          ? `${this.folder ? tilde(this.folder, this.userHome) : "This folder"} is not in a git repository.`
          : remove
            ? !r.linked
              ? "This is the repository's main checkout, not a worktree."
              : `Closes the space and deletes ${tilde(r.top, this.userHome)}. The branch stays.`
            : `A new space on a checkout in ${tilde(this.root, this.userHome)}/${r.name}/. A branch that exists is checked out; a new one starts from here.`;
    const blocked = !r || (remove && !r.linked);
    if (!remove) return this.renderCreate(t, r, blocked);
    return div().size_full().p(32).child(v_flex()
      .id("worktree")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .child(div().font_semibold().text_color(t.foreground).child(title))
      .when(r !== null || !this.error, (el) => el.child(div().text_color(t.muted).child(detail)))
      .when(remove && this.dirty, (el) => el.child(div().text_color(t.blocked).child("It has uncommitted changes: they will be lost.")))
      .when(remove && this.unpushed.length > 0, (el) => el.child(div().text_color(t.blocked).child(`Submodule ${this.unpushed.join(", ")} has commits that aren't pushed anywhere: they will be lost.`)))
      .when(!remove && !blocked, (el) =>
        el.child(
          Input.new(this.input)
            .h(32)
            .px(10)
            .items_center()
            .rounded(6)
            .border(1)
            .border_color(this.inputFocused ? t.accent : t.input)
            .bg(t.background)
            .text_color(t.foreground),
        ),
      )
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)))
      .child(div().flex_1())
      .child(
        h_flex()
          .justify_end()
          .text_size(11)
          .text_color(t.dim)
          .gap(6)
          .when(this.busy, (el) => el.child(div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)))
          .child(this.busy ? "working…" : blocked ? "Esc close" : remove ? "Enter remove · Esc cancel" : "Enter create · Esc cancel"),
      ).min_h(0).rounded(12).border(1).border_color(t.border).shadow_lg().size_full());
  }
}
