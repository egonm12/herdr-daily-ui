import { layout, layoutOptions, run, setShared, shared, window } from "herdr";
import { flag } from "./flags.js";

export const SIDEBAR = { id: "sidebar" };
export const DEFAULT_SIDEBAR_WIDTH = 268;
export const expanded = width => typeof width === "number" && width >= 120;
// The rail stays slim on every platform: on macOS the titlebar-gap strip makes room for the window buttons.
export const railWidth = () => 48;
export const sidebarMode = () => layoutOptions().sidebar_button === "hide" ? "hide" : "rail";
export const sidebarWidthKey = (name = shared("layout")) => JSON.stringify(["sidebar.width", name]);
export const resizeSidebar = px => run("layout.resize", { ...SIDEBAR, px });
// A hidden sidebar leaves the sheet at the window's edge, so a margin takes its place.
// Both changes go out together: one resize for the terminals, not two.
// On macOS the window buttons then need a top strip as tall as the sidebar's top bar (44).
const MARGIN = { id: "sheet-left-margin" };
export const TITLEBAR_GAP = { id: "titlebar-gap" };
const macos = () => window()?.platform === "macos";
export const hideSidebar = () => {
  run("layout.hide", SIDEBAR); run("layout.show", MARGIN);
  if (macos()) run("layout.show", TITLEBAR_GAP);
};
export const showSidebar = () => {
  run("layout.show", SIDEBAR); run("layout.hide", MARGIN);
  const folded = !expanded(findNode(layout(), SIDEBAR.id)?.size?.px ?? DEFAULT_SIDEBAR_WIDTH);
  run(folded && macos() ? "layout.show" : "layout.hide", TITLEBAR_GAP);
};
// Hide or show the sidebar outright (the keyboard toggle), keeping its width.
export function toggleSidebarHidden() {
  const root = layout(), sidebar = findNode(root, SIDEBAR.id);
  if (!sidebar) return;
  if (sidebar.hidden) { showSidebar(); return; }
  if (expanded(sidebar.size?.px)) setShared(sidebarWidthKey(), sidebar.size.px);
  hideSidebar();
}

export function rememberWidth(root, sidebar) {
  if (!sidebar || (!sidebar.hidden && expanded(sidebar.size?.px))) return;
  const key = sidebarWidthKey();
  if (expanded(shared(key))) return;
  const source = root?.cloned_from?.name;
  const inherited = [
    sidebar.size?.px,
    source ? shared(sidebarWidthKey(source)) : null,
    shared("sidebar.width"),
  ].find(expanded);
  if (inherited !== undefined) setShared(key, inherited);
}

export function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

export function toggleSidebar() {
  const root = layout();
  const sidebar = findNode(root, SIDEBAR.id);
  if (!sidebar) return;
  const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
  if (sidebar.hidden || !expanded(width)) {
    rememberWidth(root, sidebar);
    const remembered = shared(sidebarWidthKey());
    resizeSidebar(expanded(width) ? width : expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
    if (sidebar.hidden) showSidebar(); else run("layout.hide", TITLEBAR_GAP);
    return;
  }
  setShared(sidebarWidthKey(), width);
  if (sidebarMode() === "hide") hideSidebar();
  else { resizeSidebar(railWidth()); if (macos()) run("layout.show", TITLEBAR_GAP); }
}

// The panel shortcuts in the sidebar's tile row; those that don't fit in two rows go to More.
export const PANELS = [
  { id: "inbox", glyph: "inbox", label: "Inbox", key: "⇧⌘I", flag: "inbox" },
  { id: "boards", glyph: "layers", label: "Boards", key: "⇧⌘B", flag: "boards" },
  { id: "files", glyph: "folder", label: "Files", key: "⇧⌘F" },
  { id: "changes", glyph: "git-compare", label: "Changes", key: "⇧⌘C" },
  { id: "session", glyph: "history", label: "Session", key: "⇧⌘Y" },
  { id: "branch", glyph: "git-branch", label: "Branch", key: "⇧⌘G" },
];

// The panels whose feature flag is on (or that have none).
export const panels = () => PANELS.filter(p => !p.flag || flag(p.flag));
export const panelEnabled = id => panels().some(p => p.id === id);

export function panelOpen(id, root = layout()) {
  if (id === "boards") { const b = findNode(root, "boards"); return Boolean(b && !b.hidden); }
  const panel = findNode(root, "panel");
  return Boolean(panel && !panel.hidden && findNode(root, "panel-body")?.active === id);
}

export function togglePanel(id) {
  if (!panelEnabled(id)) return;
  const root = layout(), boards = id === "boards";
  const panel = findNode(root, boards ? "boards" : "panel");
  if (!panel) return;
  if (panelOpen(id, root)) {
    run("layout.hide", { id: panel.id });
    return;
  }
  setShared(`daily.panel-reveal.${id}`, layoutOptions().panel_motion !== false ? Date.now() : null);
  if (!boards) run("layout.select", { stack: "panel-body", child: id });
  run("layout.show", { id: panel.id });
}
