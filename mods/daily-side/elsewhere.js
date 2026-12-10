// Agents that need the person in profiles other than the active one.
// Blocked asks for an answer (red, counted, on the Dock badge); done only finished (a quiet check).
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { shared, spaces } from "herdr";
import { activeProfile, profileOf, profiles } from "./profile.js";

const seenBlock = (a) => a.status === "blocked" && (shared("profile.seen-blocks") ?? {})[a.address] === a.since;

// Per profile: its blocked and done agents, oldest first. Includes the active profile.
export function waitingByProfile(ag) {
  const all = new Map(spaces().map(s => [s.id, s])), out = new Map();
  for (const a of ag) {
    if (!(a.status === "blocked" || a.status === "done") || seenBlock(a) || !all.has(a.space)) continue;
    const id = profileOf(all.get(a.space));
    const w = out.get(id) ?? { blocked: [], done: [] };
    w[a.status].push(a);
    out.set(id, w);
  }
  const old = (x, y) => (x.since ?? Infinity) - (y.since ?? Infinity);
  for (const w of out.values()) { w.blocked.sort(old); w.done.sort(old); }
  return out;
}

// Other profiles that wait, in profile order: blocked ones first.
export function elsewhere(ag) {
  const by = waitingByProfile(ag), active = activeProfile();
  const list = profiles().filter(p => p.id !== active && by.has(p.id)).map(p => ({ profile: p, ...by.get(p.id) }));
  return [...list.filter(w => w.blocked.length), ...list.filter(w => !w.blocked.length)];
}

// One badge per waiting profile, on the corner of its mark: the number of agents waiting there.
// Red when any of them needs an answer, blue when they only finished.
export function waitBadge(t, w, id) {
  const n = w.blocked.length + w.done.length;
  return h_flex().id(id).absolute().top(0).right(-1).h(16).min_w(16).px(n > 9 ? 3 : 0).rounded_full()
    .items_center().justify_center().border(1.5).border_color(t.chrome)
    .bg(w.blocked.length ? t.blocked : t.done).text_color(t.background)
    .text_size(9).font_semibold().child(String(n));
}

// Compatibility for the picker: the same badge, placed inline.
export function waitChip(t, w, id) {
  if (!w) return div().flex_none();
  return div().relative().size(15).child(waitBadge(t, w, id));
}

// Plain words for tooltips: "Work: 1 needs you, 2 done".
export function waitWords(list) {
  return list.map(w => `${w.profile.name}: ${[w.blocked.length && `${w.blocked.length} need${w.blocked.length === 1 ? "s" : ""} you`, w.done.length && `${w.done.length} done`].filter(Boolean).join(", ")}`).join(" · ");
}
