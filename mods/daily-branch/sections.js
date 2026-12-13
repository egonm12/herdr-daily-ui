// The Branch panel's content: header, next steps, banners and the foldable sections.
// Every function takes the view `v` (state and actions live in main.js) and returns elements.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settings, home } from "herdr";
import { ago } from "./git.js";
import { tint } from "./status.js";
import { ico, pill, avatar, ibtn, btn, section, row, add, del, filePath, statusIcon, banner } from "./ui.js";

const tilde = (p) => { const h = home?.(); return h && p?.startsWith(h) ? `~${p.slice(h.length)}` : p; };
export const REVIEW_LABEL = { changes: "Changes requested", approved: "Approved", required: "Review required" };
const REVIEWER = { changes: ["Changes requested", "blocked"], approved: ["Approved", "ok"], pending: ["Pending", "neutral"], requested: ["Requested", "done"], commented: ["Commented", "neutral"] };
const MY_REVIEW = { none: "not started", approved: "approved", changes: "changes requested", commented: "commented", pending: "requested", requested: "requested" };

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// --- header -----------------------------------------------------------------

export function followLine(v, t) {
  const pinned = Boolean(v.pin);
  return h_flex().w_full().gap(6).items_center().text_size(10).text_color(t.dim)
    .child(pinned ? ico("pin", 11, t.working) : div().size(6).flex_none().rounded_full().bg(t.accent))
    .child(div().flex_1().min_w(0).truncate().child(pinned
      ? `Pinned to ${v.pin.space ?? "space"} / ${v.local?.branch ?? v.pin.tab ?? ""}`
      : `Following ${v.target?.program ?? "terminal"} · ${v.target?.space ?? "space"} / ${v.target?.tab ?? ""}`))
    .child(h_flex().id("pin").h(18).px(6).items_center().rounded(4).border_1().border_color(t.input).text_size(10).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover)).tooltip(pinned ? "Follow the focused terminal again" : "Keep showing this branch when focus moves")
      .on_click((_e, cx) => v.togglePin(cx)).child(pinned ? "Follow focus" : "Pin"));
}

function freshness(v) {
  if (v.ghErr?.kind === "offline") return "offline";
  if (v.loadingGh) return "updating…";
  return v.ghAt ? `${ago(v.ghAt)} ago` : v.localAt ? `${ago(v.localAt)} ago` : "";
}

export function compareRow(v, t, m) {
  if (!m.base) return null;
  const hasOverride = v.override() != null;
  const el = v_flex().w_full().gap(4).child(h_flex().w_full().gap(6).items_center().text_size(11).text_color(t.muted)
    .child("vs")
    .child(h_flex().id("cmp").h(22).px(7).gap(4).items_center().rounded(4).border_1().border_color(t.input).text_color(t.foreground).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => v.toggleCompare(cx))
      .child(div().max_w(150).truncate().font_family(settings().font_family ?? "JetBrains Mono").text_size(11).child(m.base))
      .child(ico("chevron", 11, t.dim)))
    .child(div().text_color(t.ansi2).child(`↑${m.ahead}`)).child(div().text_color(t.blocked).child(`↓${m.behind}`))
    .when(Boolean(m.stackedOn), (e) => e.child(div().tooltip(`The base is the branch of #${m.stackedOn.number}`).child(pill(t, `Stacked on #${m.stackedOn.number}`, "acc")))));
  if (!v.cmpOpen) return el;
  const opts = v.compareOptions(m);
  return el.child(v_flex().w_full().p(4).rounded(8).bg(t.popover ?? t.raised).border_1().border_color(t.border)
    .child(div().px(6).py(3).text_size(10).text_color(t.dim).child("Compare against"))
    .children(opts.map((o, i) => h_flex().id(`base-${i}`).h(26).px(6).gap(8).items_center().rounded(4).cursor_pointer().when(o.name === m.base, (e) => e.bg(t.selected))
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => v.setBase(o.name, cx))
      .child(div().flex_1().min_w(0).truncate().text_size(11).font_family(settings().font_family ?? "JetBrains Mono").child(o.name))
      .child(div().text_size(10).text_color(t.dim).child(o.note))))
    .child(h_flex().px(6).py(4).gap(6).items_center().text_size(10).text_color(t.dim).child(`Kept for ${m.branch ?? "this branch"}.`)
      .when(hasOverride, (e) => e.child(div().id("reset-base").text_color(t.accent).cursor_pointer().on_click((_e, cx) => v.setBase(null, cx)).child("Reset")))));
}

export function header(v, t, m) {
  const mono = settings().font_family ?? "JetBrains Mono";
  const p = m.pr;
  const el = v_flex().w_full().flex_none().p(12).gap(8).border_b(1).border_color(t.border)
    .when(v.mode === "panel", (e) => e.child(followLine(v, t)))
    .child(h_flex().w_full().gap(6).items_center()
      .child(ico("branch", 14, t.dim))
      .child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(13).font_medium().tooltip(m.branch ?? "").child(m.detached ? `HEAD detached at ${m.head ?? ""}` : m.branch ?? ""))
      .child(div().flex_none().text_size(10).text_color(t.dim).child(freshness(v)))
      .child(ibtn(t, "refresh", "refresh", "Refresh", (cx) => v.refreshAll(cx, true), { spin: v.loadingGh || v.loadingLocal }))
      .when(v.mode === "panel" && Boolean(p), (e) => e.child(ibtn(t, "full", "expand", "Open full screen  ⇧⌘R", () => v.openFull()))))
    .child(div().text_size(11).text_color(t.dim).child(`${m.repo ?? tilde(m.root ?? "")}${m.worktree ? ` · worktree ${m.worktree}` : ""}`));
  if (m.detached) return el.child(div().text_size(11).text_color(t.dim).child("Not on a branch, so there is no PR or base to compare."));
  if (p) {
    el.child(div().text_size(13).font_medium().child(div().child(`#${p.number} ${p.title}`)))
      .child(h_flex().w_full().gap(6).items_center().flex_wrap()
        .child(pill(t, p.draft ? "Draft" : p.state, p.draft ? "neutral" : p.state === "Open" ? "acc" : "done"))
        .when(Boolean(p.review), (e) => e.child(pill(t, p.review === "approved" ? "✓ Approved" : REVIEW_LABEL[p.review], p.review === "changes" ? "blocked" : p.review === "approved" ? "ok" : "done")))
        .when(p.mergeable === "conflicts", (e) => e.child(pill(t, "Conflicts with base", "work")))
        .when(p.mergeable === "clean", (e) => e.child(pill(t, "Mergeable", "ok")))
        .child(div().flex_1())
        .child(h_flex().children(m.reviewers.slice(0, 5).map((r, i) => div().ml(i ? -4 : 0).child(avatar(t, r.login, r.st))))))
      .when(!p.mine, (e) => e.child(div().text_size(11).text_color(t.dim).child(`by ${p.author}`)));
  }
  el.child(compareRow(v, t, m));
  const actions = h_flex().w_full().gap(6).items_center().flex_wrap();
  if (p) {
    actions.child(btn(t, "gh-open", "GitHub", () => v.openUrl(p.url), { icon: "ext" }))
      .child(btn(t, "gh-copy", v.copied ? "Copied" : "Copy link", (cx) => v.copy(p.url, cx), { icon: "link" }));
    if (p.draft && p.mine) actions.child(btn(t, "gh-ready", v.busy === "ready" ? "Marking…" : "Ready for review", (cx) => v.ready(cx), { disabled: v.busy === "ready" }));
  } else if (!m.isDefault && !m.detached && m.root && m.ghReady) {
    actions.child(btn(t, "gh-create", v.busy === "create" ? "Opening…" : "Create PR", (cx) => v.createPr(cx), { primary: true, disabled: v.busy === "create" }));
  }
  return el.child(actions).when(Boolean(v.note), (e) => e.child(div().text_size(11).text_color(t.ansi1).child(v.note)));
}

// --- banners and next steps -------------------------------------------------

export function ghBanner(v, t) {
  const kind = v.ghErr?.kind;
  if (kind === "missing" || kind === "signedout") {
    const cmd = kind === "missing" ? "brew install gh && gh auth login" : "gh auth login";
    return banner(t, { icon: "warn", tintColor: t.working, children: [
      div().child(kind === "missing" ? "The GitHub CLI isn't installed, so PR, checks and reviews are hidden." : "The GitHub CLI isn't signed in, so PR, checks and reviews are hidden."),
      div().font_family(settings().font_family ?? "JetBrains Mono").text_size(11).text_color(t.foreground).child(cmd),
      h_flex().gap(6).mt(2).child(btn(t, "setup-agent", v.setupNote ?? "Set up with an agent", (cx) => v.setupWithAgent(kind, cx)))
        .child(btn(t, "setup-copy", v.copied ? "Copied" : "Copy command", (cx) => v.copy(cmd, cx))),
    ] });
  }
  if (v.ghErr) {
    const when = v.ghAt ? `Showing what was loaded ${ago(v.ghAt)} ago.` : "";
    return banner(t, { icon: "cloud-off", children: [div().child(kind === "offline" ? `Can't reach GitHub. ${when}` : `GitHub didn't answer: ${v.ghErr.text}. ${when}`),
      h_flex().child(btn(t, "retry", "Retry", (cx) => v.refreshGh(cx, true)))] });
  }
  return null;
}

export function nextRow(v, t, m) {
  const p = m.pr;
  if (!p) return null;
  const wrap = (bg, kids) => h_flex().mx(12).mt(8).px(10).py(8).gap(8).items_center().flex_wrap().rounded(8).bg(tint(bg, "1a")).text_size(12).children(kids);
  if (p.mine) {
    const failing = m.checks.filter((c) => c.st === "fail").length, threads = m.threads.length;
    const steps = [];
    if (failing) steps.push(btn(t, "step-checks", `Fix ${plural(failing, "failing check")}`, (cx) => v.jump("checks", cx)));
    if (threads) steps.push(btn(t, "step-threads", `Answer ${plural(threads, "thread")}`, (cx) => v.jump("threads", cx)));
    if (p.mergeable === "conflicts" && m.root) steps.push(btn(t, "step-merge", `Resolve conflict with ${m.base}`, () => v.mergeBase(m)));
    if (!steps.length) return null;
    return wrap(t.blocked, [div().font_medium().child("Next"), ...steps]);
  }
  const state = MY_REVIEW[m.myReview] ?? "not started";
  return wrap(t.done, [div().flex_1().min_w(0).child(`Your review: ${state} · ${plural(m.files.length, "file")}, ${plural(m.threads.length, "open thread")}`),
    ...(v.mode === "panel" ? [btn(t, "review-open", "Open", () => v.openFull())] : [])]);
}

// --- sections ---------------------------------------------------------------

const sum = (text, color) => ({ text, color });

export function checksSection(v, t, m) {
  if (!m.checks.length) return null;
  const f = m.checks.filter((c) => c.st === "fail"), r = m.checks.filter((c) => c.st === "run"), p = m.checks.filter((c) => c.st === "pass");
  const shown = v.showPass ? m.checks : m.checks.filter((c) => c.st !== "pass");
  const body = [];
  for (const c of shown) {
    const hasLog = c.st === "fail" && (c.job || c.run), open = v.openLogs.has(c.name), log = v.logs.get(c.name);
    body.push(row(t, `chk-${c.name}`).when(c.st === "fail", (e) => e.bg(tint(t.blocked, "14"))).when(Boolean(hasLog), (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => v.toggleLog(c, cx)))
      .child(statusIcon(t, c.st))
      .child(div().flex_1().min_w(0).truncate().child(c.name))
      .when(Boolean(hasLog), (e) => e.child(div().text_size(10).text_color(t.dim).child(open ? "hide log" : "log")))
      .child(div().flex_none().text_size(10).text_color(t.dim).child(`${c.st === "run" ? "running " : ""}${c.time}`))
      .child(c.url ? ibtn(t, `chk-open-${c.name}`, "ext", "Open on GitHub", () => v.openUrl(c.url), { size: 12 }) : div()));
    if (hasLog && open) {
      body.push(v_flex().w_full().mx(0).p(8).rounded(6).bg(t.canvas).font_family(settings().font_family ?? "JetBrains Mono").text_size(10).gap(1)
        .children(!log || log.state === "loading" ? [div().text_color(t.dim).child("Loading log…")]
          : log.state === "error" ? [div().text_color(t.ansi1).child(log.text)]
          : log.lines.length ? log.lines.map((l) => div().text_color(/error|✗|fail|panic|exception/i.test(l) ? t.ansi1 : t.muted).child(l || " ")) : [div().text_color(t.dim).child("No failed step output")]));
    }
  }
  if (p.length && !v.showPass) body.push(row(t, "chk-pass").text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { v.showPass = true; cx.notify(); })
    .child(statusIcon(t, "pass")).child(div().flex_1().child(`${p.length} passed`)).child(div().text_size(10).text_color(t.dim).child("show")));
  if (f.length) body.push(div().px(0).py(4).child(btn(t, "rerun", v.busy === "rerun" ? "Rerunning…" : `Rerun ${f.length} failed`, (cx) => v.rerun(f, cx), { icon: "rerun", spin: v.busy === "rerun", disabled: v.busy === "rerun" })));
  return section(t, { id: "checks", title: "Checks", folded: v.folded("checks", false), onToggle: (cx) => v.toggle("checks", false, cx), body,
    summary: [...(f.length ? [sum(`${f.length} failing`, t.blocked)] : []), ...(r.length ? [sum(`${r.length} running`, t.working)] : []), sum(`${p.length} passed`)] });
}

export function threadsSection(v, t, m) {
  if (!m.pr) return null;
  const body = m.threads.length ? m.threads.map((th, i) => v_flex().id(`thr-${i}`).w_full().p(6).gap(2).rounded(6).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => v.openUrl(`${m.pr.url}/files`))
    .child(h_flex().gap(6).items_center().text_size(12).child(avatar(t, th.who, null, 14)).child(div().font_medium().child(th.who))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(`${(th.file ?? "").split("/").pop()}${th.line ? `:${th.line}` : ""}`))
      .when(th.replies > 0, (e) => e.child(div().text_size(10).text_color(t.dim).child(plural(th.replies, "reply", "replies")))))
    .child(div().pl(20).text_size(12).text_color(t.muted).child(th.q))) : [div().px(6).py(4).text_size(12).text_color(t.dim).child("No unresolved threads")];
  return section(t, { id: "threads", title: "Unresolved threads", folded: v.folded("threads", false), onToggle: (cx) => v.toggle("threads", false, cx), body, summary: m.threads.length ? [sum(String(m.threads.length))] : [] });
}

export function reviewersSection(v, t, m) {
  if (!m.reviewers.length) return null;
  return section(t, { id: "reviewers", title: "Reviewers", folded: v.folded("reviewers", false), onToggle: (cx) => v.toggle("reviewers", false, cx),
    body: m.reviewers.map((r) => row(t, `rv-${r.login}`).child(avatar(t, r.login, r.st, 16)).child(div().flex_1().child(r.login)).child(pill(t, ...REVIEWER[r.st]))) });
}

const bar = (t, a, d) => {
  const total = a + d || 1, g = Math.round((5 * a) / total);
  return h_flex().flex_none().gap(1).children([0, 1, 2, 3, 4].map((i) => div().w(4).h(8).rounded(1).bg(i < g ? t.ansi2 : d && i < 5 ? t.ansi1 : t.border)));
};

export function filesSection(v, t, m) {
  if (!m.files.length) return null;
  const a = m.files.reduce((s, f) => s + f.add, 0), x = m.files.reduce((s, f) => s + f.del, 0), shown = m.files.slice(0, 60);
  return section(t, { id: "files", title: `Changed vs ${m.base ?? "base"}`, folded: v.folded("files", false), onToggle: (cx) => v.toggle("files", false, cx),
    summary: [sum(plural(m.files.length, "file")), sum(`+${a}`, t.ansi2), sum(`−${x}`, t.ansi1)],
    body: [...shown.map((f) => row(t, `file-${f.path}`).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(m.uncommittedPaths.has(f.path) ? "Open Changes" : m.pr ? "Open on GitHub" : f.path)
      .on_click(() => v.openFile(m, f.path)).child(filePath(t, f.path)).child(add(t, f.add)).when(f.del > 0, (e) => e.child(del(t, f.del))).child(bar(t, f.add, f.del))),
      ...(m.files.length > shown.length ? [div().px(6).py(4).text_size(11).text_color(t.dim).child(`and ${m.files.length - shown.length} more`)] : [])] });
}

export function uncommittedSection(v, t, m) {
  if (m.uncommitted == null) return null;
  const list = m.uncommitted;
  const body = list.length ? [...list.slice(0, 40).map((f) => row(t, `unc-${f.path}`)
    .child(div().w(12).text_size(10).text_color(f.status === "A" ? t.ansi2 : f.status === "M" ? t.working : t.ansi1).child(f.status)).child(filePath(t, f.path))),
    div().py(4).child(btn(t, "open-changes", "Open in Changes →", () => v.openChanges()))]
    : [div().px(6).py(4).text_size(12).text_color(t.dim).child("Working tree clean")];
  return section(t, { id: "unc", title: "Uncommitted", folded: v.folded("unc", false), onToggle: (cx) => v.toggle("unc", false, cx), body, summary: list.length ? [sum(String(list.length), t.working)] : [] });
}

export function commitsSection(v, t, m, foldDefault) {
  if (!m.commits.length) return null;
  const mono = settings().font_family ?? "JetBrains Mono";
  return section(t, { id: "commits", title: m.isDefault || m.detached ? "Recent commits" : "Commits", folded: v.folded("commits", foldDefault), onToggle: (cx) => v.toggle("commits", foldDefault, cx),
    summary: [sum(String(m.commits.length))],
    body: m.commits.slice(0, 30).map((c, i) => row(t, `cm-${i}`).child(div().flex_none().font_family(mono).text_size(10).text_color(t.dim).child(c.sha))
      .child(div().flex_1().min_w(0).truncate().child(c.subject)).child(div().flex_none().text_size(10).text_color(t.dim).child(ago(c.at)))) });
}

export function behindNote(v, t, m) {
  if (!m.isDefault || !m.behind) return null;
  return h_flex().mx(12).mt(8).px(10).py(8).gap(8).rounded(8).bg(tint(t.working, "1a")).text_size(12)
    .child(`↓${m.behind} behind ${m.baseRef ?? m.base}. Pull before you branch.`);
}
