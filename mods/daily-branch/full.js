// The full-screen tab: a PR picker on the left, one pinned PR on the right.
import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, Scrollbar } from "gpui-base";
import { settings, home } from "herdr";
import { openPrs, searchPrs } from "./gh.js";
import * as S from "./sections.js";
import { ico, pill, btn, statusIcon } from "./ui.js";

export function loadPicker(v, cx) {
  const ctx = v.ctx, opts = v.opts(), repo = v.fullPr?.repo;
  if (!v.search) {
    v.search = InputState.new({ placeholder: "PR number, title or URL" });
    v.search.on("change", (_e, cx) => { v.pickerQuery = v.search.value(); cx.notify(); });
    v.search.on("submit", (_e, cx) => {
      const m = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(v.pickerQuery ?? "") ?? null;
      if (m) v.retarget(m[1], Number(m[2]), cx);
      else if (/^#?\d+$/.test((v.pickerQuery ?? "").trim())) v.retarget(repo, Number(v.pickerQuery.replace("#", "")), cx);
    });
  }
  cx.spawn(async (cx) => {
    const [needs, mine, waiting] = await Promise.all([searchPrs("needs", opts).catch(() => []), repo ? openPrs(repo, opts).catch(() => []) : [], searchPrs("waiting", opts).catch(() => [])]);
    if (v.ctx !== ctx && v.pickerData) return;
    v.pickerData = { needs, repo: mine, waiting }; cx.notify();
  });
}

const label = (t, text) => div().px(16).pt(12).pb(4).text_size(10).text_color(t.dim).child(text.toUpperCase());

function prRow(v, t, p, repoName) {
  const repo = p.repository?.nameWithOwner ?? repoName, sel = v.fullPr?.number === p.number && v.fullPr?.repo === repo;
  return v_flex().id(`pr-${repo}-${p.number}`).w_full().px(16).py(6).gap(2).cursor_pointer().when(sel, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => v.retarget(repo, p.number, cx))
    .child(div().text_size(12).truncate().child(p.title))
    .child(h_flex().gap(6).items_center().text_size(10).text_color(t.dim).child(`#${p.number}`).when(repo !== repoName, (e) => e.child(div().truncate().child(repo)))
      .child(div().flex_1().truncate().child(p.author?.login ?? "")).when(p.isDraft, (e) => e.child("draft")).when(p.ck && p.ck !== "none", (e) => e.child(statusIcon(t, p.ck))));
}

function picker(v, t) {
  const d = v.pickerData, q = (v.pickerQuery ?? "").trim().toLowerCase();
  const match = (p) => !q || String(p.number) === q.replace("#", "") || p.title.toLowerCase().includes(q) || (p.url ?? "").toLowerCase().includes(q);
  const sec = (title, list, repoName) => list.filter(match).length ? [label(t, title), ...list.filter(match).map((p) => prRow(v, t, p, repoName))] : [];
  const rows = d ? [...sec("Needs you", d.needs, v.fullPr?.repo), ...sec("This repo", d.repo, v.fullPr?.repo), ...sec("Waiting on others", d.waiting, v.fullPr?.repo)] : [div().p(16).text_size(11).text_color(t.dim).child("Loading pull requests…")];
  return v_flex().w(280).flex_none().h_full().border_r(1).border_color(t.border).bg(t.surface)
    .child(h_flex().h(36).mx(12).my(8).px(10).gap(6).items_center().flex_none().rounded(8).border_1().border_color(t.input).bg(t.background)
      .child(ico("search", 13, t.dim)).child(v.search ? Input.new(v.search).flex_1().text_size(12).text_color(t.foreground) : div()))
    .child(div().flex_1().min_h(0).relative()
      .child(v_flex().id("picker-list").absolute().inset_0().overflow_y_scroll().pb(12).children(rows))
      .child(Scrollbar.vertical("picker-list").absolute().inset_0()));
}

function mainHeader(v, t, m) {
  const p = m.pr, mono = settings().font_family ?? "JetBrains Mono";
  if (!p) return v_flex().p(16).gap(6).child(div().text_size(13).text_color(t.dim).child(v.ghErr ? v.ghErr.text : v.loadingGh ? "Loading pull request…" : "Pull request not found"));
  return v_flex().w_full().flex_none().p(16).gap(10).border_b(1).border_color(t.border)
    .child(h_flex().gap(8).items_center().flex_wrap().child(pill(t, "Pinned", "neutral")).child(div().text_size(11).text_color(t.dim).child(p.repo)).child(div().flex_1())
      .child(m.root ? pill(t, `Local · worktree ${m.worktree ?? "main checkout"}`, "ok")
        : h_flex().gap(6).items_center().child(pill(t, "From GitHub", "neutral")).child(btn(t, "checkout", "Check out in new worktree", () => v.checkoutWorktree(), { disabled: !v.folder })))
      .child(btn(t, "gh-open", "GitHub", () => v.openUrl(p.url), { icon: "ext" }))
      .child(btn(t, "gh-copy", v.copied ? "Copied" : "Copy link", (cx) => v.copy(p.url, cx), { icon: "link" })))
    .child(div().text_size(15).font_semibold().child(`#${p.number} ${p.title}`))
    .child(h_flex().gap(8).items_center().flex_wrap()
      .child(pill(t, p.draft ? "Draft" : p.state, p.draft ? "neutral" : "acc"))
      .when(Boolean(p.review), (e) => e.child(pill(t, p.review === "approved" ? "✓ Approved" : S.REVIEW_LABEL[p.review], p.review === "changes" ? "blocked" : p.review === "approved" ? "ok" : "done")))
      .when(p.mergeable === "conflicts", (e) => e.child(pill(t, "Conflicts with base", "work")))
      .when(p.mergeable === "clean", (e) => e.child(pill(t, "Mergeable", "ok")))
      .child(div().text_size(11).text_color(t.dim).child(`by ${p.author} · `))
      .child(div().text_size(11).font_family(mono).text_color(t.muted).child(p.head)))
    .child(m.root ? S.compareRow(v, t, m) : div().text_size(11).text_color(t.muted).child(`vs ${p.base}`));
}

export function renderFull(v, t, cx) {
  const m = v.model(), p = m.pr;
  const own = p?.mine;
  const left = [], right = [];
  v.index = {};
  const note = S.ghBanner(v, t);
  if (note) left.push(note);
  if (p) {
    const next = S.nextRow(v, t, m);
    if (own) left.push(next, S.checksSection(v, t, m), S.threadsSection(v, t, m), S.reviewersSection(v, t, m));
    else left.push(next, S.threadsSection(v, t, m), S.reviewersSection(v, t, m), S.checksSection(v, t, m));
    right.push(S.filesSection(v, t, m), own ? S.uncommittedSection(v, t, m) : null, S.commitsSection(v, t, m, false));
  }
  return h_flex().id("branch-full").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
    .child(picker(v, t))
    .child(v_flex().flex_1().min_w(0).h_full()
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("full-scroll").absolute().inset_0().overflow_y_scroll().track_scroll(v.scroll)
          .child(mainHeader(v, t, m))
          .child(h_flex().w_full().items_start().child(v_flex().flex_1().min_w(0).children(left.filter(Boolean))).child(v_flex().flex_1().min_w(0).border_l(1).border_color(t.border).children(right.filter(Boolean))))
        ).child(Scrollbar.vertical("full-scroll").absolute().inset_0())));
}
