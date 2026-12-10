// Themes per profile and per space. Each keeps a light and a dark choice; null means "inherit".
// A space's choice wins over its profile's, which wins over the layout's own pair.
// The profile-controller applies the result with `app.theme`, which sets the half matching
// the theme's lightness, so both halves are set separately.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { layouts, run, setShared, settings, shared, spaces, themes } from "herdr";
import { activeProfile, profileOf, profileSettings, updateProfile } from "./profile.js";

export const DEFAULT_THEME = { light: "daily-light", dark: "daily-dark" };
const SPACE_KEY = "space.themes";
const SLOTS = ["light", "dark"];

const clean = v => ({ light: typeof v?.light === "string" ? v.light : null, dark: typeof v?.dark === "string" ? v.dark : null });
export const spaceTheme = id => clean((shared(SPACE_KEY) ?? {})[id]);
export const profileTheme = id => clean(profileSettings(id)?.theme);

/** The themes that can be picked: presets and themes/*.json, minus themes owned by another layout. */
export function pickableThemes() {
  const owned = new Set(layouts().filter(n => n !== "daily"));
  return themes().filter(x => !owned.has(x.name));
}

/** The {light, dark} pair for a space (or the active profile when no space is shown). */
export function resolveTheme(space) {
  const s = space ? spaceTheme(space.id) : clean(null);
  const p = profileTheme(space ? profileOf(space) : activeProfile());
  return Object.fromEntries(SLOTS.map(k => [k, s[k] ?? p[k] ?? DEFAULT_THEME[k]]));
}

export function setSpaceTheme(id, slot, name) {
  const all = { ...(shared(SPACE_KEY) ?? {}) }, next = { ...spaceTheme(id), [slot]: name };
  if (!next.light && !next.dark) delete all[id]; else all[id] = next;
  setShared(SPACE_KEY, all);
}
export function clearSpaceTheme(id) {
  const all = { ...(shared(SPACE_KEY) ?? {}) };
  delete all[id];
  setShared(SPACE_KEY, all);
}
/** Spaces of a profile that set their own theme, so the profile's choice doesn't show there. */
export function overridingSpaces(profile) {
  return spaces().filter(s => profileOf(s) === profile && (spaceTheme(s.id).light || spaceTheme(s.id).dark));
}
export function setProfileTheme(id, slot, name) {
  updateProfile(id, { theme: { ...profileTheme(id), [slot]: name } });
}

/** Applies the shown space's pair when it changes. Holds the last pair it applied, so a pick
 *  made in Herdr's own theme menu stays until the space or a theme choice changes. */
export class ThemeSync {
  constructor() { this.last = null; }
  sync() {
    const shown = spaces().find(s => s.active);
    const want = resolveTheme(shown);
    const valid = new Set(themes().map(x => x.name));
    for (const k of SLOTS) {
      if (this.last?.[k] === want[k] || !valid.has(want[k])) continue;
      run("app.theme", { name: want[k] });
    }
    this.last = want;
  }
}

/** "rex-abyssal-trench" -> "Abyssal Trench", "daily-light" -> "Daily Light". */
export const themeLabel = name => String(name ?? "").replace(/^rex-/, "").split(/[-_ ]+/).filter(Boolean)
  .map(w => w[0].toUpperCase() + w.slice(1)).join(" ");

const chip = (t, id, selected, body, onPick) => v_flex().id(id).w(104).flex_none().gap(4).p(selected ? 3 : 4).rounded(8).cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation())
  .border(selected ? 2 : 1).border_color(selected ? t.accent : t.border).hover(e => e.bg(t.hover))
  .on_click((_e, cx) => { onPick(); cx.notify(); }).children(body);

const toggle = (t, id, on, text, onPick) => h_flex().id(id).h(26).px(8).gap(6).items_center().rounded(6).cursor_pointer()
  .border(1).border_color(on ? t.accent : t.input).bg(on ? t.selected : t.background).text_size(12).text_color(t.foreground)
  .hover(e => e.bg(t.hover)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => { onPick(); cx.notify(); })
  .children([div().w(10).text_color(t.accent).child(on ? "✓" : ""), div().child(text)]);

// A tiny window: sidebar (chrome) on the left, the terminal with text, an accent bar and ANSI dots.
const swatch = c => h_flex().h(40).w_full().overflow_hidden().rounded(5).border(1).border_color(c.border ?? "#00000022").bg(c.background ?? "#000000").children([
  v_flex().w(16).h_full().flex_none().gap(3).p(3).bg(c.chrome ?? c.background).children([
    div().h(3).w_full().rounded(1).bg(c.accent ?? c.foreground), div().h(3).w_full().rounded(1).bg(c.border ?? c.dim),
    div().h(3).w_full().rounded(1).bg(c.border ?? c.dim),
  ]),
  v_flex().flex_1().min_w(0).px(5).py(4).gap(3).children([
    h_flex().gap(3).items_center().children([
      div().text_size(10).font_semibold().text_color(c.foreground ?? "#ffffff").child("Aa"),
      ...[c.ansi1, c.ansi2, c.ansi3, c.ansi4, c.ansi5].filter(Boolean).map(x => div().w(5).h(5).rounded_full().bg(x)),
    ]),
    div().h(4).w(30).rounded(2).bg(c.accent ?? c.foreground),
  ]),
]);

/** Theme cards per appearance (light, dark). `current` is {light, dark} with null for inherit;
 *  `inherited` is the pair used then, marked on its card; `pick(slot, nameOrNull)` saves. */
export function themePicker(t, prefix, current, inherited, inheritLabel, pick) {
  const all = pickableThemes(), dark = !!settings().dark;
  return v_flex().id(`${prefix}-themes`).w_full().gap(10).children(SLOTS.map(slot => {
    const list = all.filter(x => x.light === (slot === "light"));
    const inheriting = !current[slot], used = current[slot] ?? inherited[slot];
    return v_flex().id(`${prefix}-${slot}`).w_full().gap(6).children([
      h_flex().gap(8).items_center().children([
        div().text_size(12).font_semibold().text_color(t.foreground).child(slot === "light" ? "Light mode" : "Dark mode"),
        ...((slot === "dark") === dark ? [div().text_size(10).px(5).rounded(4).bg(t.raised).text_color(t.muted).child("active now")] : []),
        div().flex_1(),
        toggle(t, `${prefix}-${slot}-inherit`, inheriting, `${inheritLabel} (${themeLabel(inherited[slot])})`, () => pick(slot, inheriting ? inherited[slot] : null)),
      ]),
      h_flex().id(`${prefix}-${slot}-cards`).w_full().flex_wrap().gap(6).when(inheriting, e => e.opacity(0.6)).children(
        list.map(x => chip(t, `${prefix}-${slot}-${x.name.replace(/[^a-zA-Z0-9_-]/g, "-")}`, used === x.name, [
          swatch(x.colors), div().truncate().text_size(11).text_color(t.foreground).child(themeLabel(x.name)),
        ], () => pick(slot, x.name)))),
    ]);
  }));
}
