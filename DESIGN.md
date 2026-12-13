---
name: Herdr daily
description: A personal Herdr layout for running coding agents across spaces, tabs and profiles.
colors:
  verdigris: "#0b7169"
  verdigris-dark: "#4fd1bf"
  ink: "#1f1c17"
  ink-dark: "#efece6"
  stone-muted: "#57514a"
  stone-muted-dark: "#aca69c"
  stone-dim: "#6b645b"
  stone-dim-dark: "#8b857b"
  paper: "#ffffff"
  paper-dark: "#1a1917"
  linen: "#ece8e1"
  linen-dark: "#121110"
  canvas: "#f5f2ed"
  canvas-dark: "#161513"
  popover: "#fffefb"
  popover-dark: "#252320"
  raised-dark: "#2b2926"
  hairline: "#3a2a101c"
  hairline-dark: "#ffffff17"
  input-stroke: "#3a2a1030"
  input-stroke-dark: "#ffffff26"
  hover-wash: "#3a2a100f"
  hover-wash-dark: "#ffffff0f"
  amber-working: "#975700"
  amber-working-dark: "#f0b44c"
  signal-red: "#b9321c"
  signal-red-dark: "#ff7b63"
  done-blue: "#2a5fcf"
  done-blue-dark: "#7ea9ff"
  idle-stone: "#a19a8f"
  idle-stone-dark: "#6c675f"
typography:
  heading:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
  title:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
  body:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
  label:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 500
  micro:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "10px"
    fontWeight: 500
  terminal:
    fontFamily: "JetBrains Mono, monospace"
    fontSize: "14px"
    fontWeight: 500
rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  full: "9999px"
spacing:
  xxs: "2px"
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "12px"
components:
  sidebar-row:
    textColor: "{colors.stone-muted}"
    rounded: "{rounded.md}"
    padding: "0 8px"
    height: "34px"
  sidebar-row-selected:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
  space-row:
    textColor: "{colors.stone-muted}"
    rounded: "{rounded.md}"
    padding: "0 8px"
    height: "32px"
  space-tile:
    textColor: "{colors.paper}"
    rounded: "{rounded.xs}"
    size: "18px"
  chip-blocked:
    backgroundColor: "{colors.signal-red}"
    textColor: "{colors.paper}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "0 8px"
    height: "20px"
  chip-working:
    textColor: "{colors.amber-working}"
    typography: "{typography.label}"
    height: "20px"
  chip-done:
    backgroundColor: "{colors.done-blue}"
    textColor: "{colors.done-blue}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    height: "20px"
  switcher-panel:
    backgroundColor: "{colors.popover}"
    rounded: "{rounded.lg}"
    padding: "6px"
  switcher-row:
    rounded: "{rounded.md}"
    padding: "0 8px"
    height: "40px"
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 14px"
    height: "32px"
  button-danger-confirm:
    backgroundColor: "{colors.signal-red}"
    textColor: "{colors.paper}"
    rounded: "{rounded.md}"
    height: "32px"
  button-outline:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 10px"
    height: "26px"
  input-field:
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "32px"
  board-card:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.md}"
    padding: "8px 10px"
---

# Design system: Herdr daily

## Overview

**Creative North Star: "The workbench under a warm lamp"**

Herdr daily is a tool for one person who keeps several coding agents running at once. The terminals are the work; everything around them is the bench they sit on. The chrome is warm stone and linen, quiet enough to disappear while you read agent output, and it speaks up only when an agent needs you.

Colour is spent on two things and nothing else. Each space owns a hue that washes the sidebar and marks its rows, so you always know where you are. Agent status has its own small vocabulary (amber working, red needs-you, blue done, a hollow ring for idle) that is identical in the sidebar, the switchers, the inbox and the pane headers. The verdigris accent is for focus and the keyboard, not for decoration.

The interface is dense and small-typed by design: 34px rows, 11–13px text, 4px spacing steps. It is an Operate surface: scanability, consistency and keyboard speed win over expression.

**Key characteristics:**
- Warm neutral chrome (linen sidebar, white terminal paper) in light; warm charcoal in dark.
- One hue per space, used only at the space level.
- One status language, rendered by a shared module (`status.js`).
- Flat: depth comes from tone, not shadows, except for floating overlays.
- Every navigable row shows its keyboard shortcut.

## Colors

A warm, low-chroma stone palette with one cool accent and four reserved status hues. Light and dark are composed separately (`themes/daily-light.json`, `themes/daily-dark.json`), never inverted.

### Primary
- **Verdigris** (light `verdigris`, dark `verdigris-dark`): focus rings, the cursor, the text-input focus border, drag-insertion lines and terminal selection. It marks where the keyboard is.

### Neutral
- **Ink** (`ink` / `ink-dark`): primary text, solid buttons.
- **Stone muted** (`stone-muted`): secondary text, unselected rows.
- **Stone dim** (`stone-dim`): tertiary text, shortcut keycaps, hints, empty states. Meets 4.5:1 on linen.
- **Paper** (`paper` / `paper-dark`): terminal background, cards, the selected tab.
- **Linen** (`linen` / `linen-dark`): sidebar and side-panel chrome.
- **Canvas** (`canvas`): behind cards.
- **Hairline** (`hairline`): borders and dividers, a translucent warm brown so they sit on any surface.
- **Hover wash** (`hover-wash`): row hover, inactive chip fills.

### Status (reserved)
- **Amber working** (`amber-working`): an agent is working. Spinner plus elapsed time.
- **Signal red** (`signal-red`): an agent needs you, errors, destructive confirmation. The only status that gets a filled chip.
- **Done blue** (`done-blue`): an agent finished while you weren't looking. It is unread news: a filled dot and an emphasised row name.
- **Idle stone** (`idle-stone`): an agent waiting for input. A hollow 7px ring.

### Git marks
File status letters use the terminal palette, not the status hues: added `ansi2` (green), modified `ansi3` (amber-brown), deleted and conflicted `ansi1` (red). Signal red stays reserved for agents and destructive actions.

### Space hues
Each space gets one of nine strong hues (`#1b8a7e`, `#c8653a`, `#3f74d9`, `#7461e0`, `#2f8f55`, `#c24f84`, `#367b9d`, `#986e34`, `#8a536d`), chosen in the space menu or hashed from its id (`space-mark.js`). Tile ink is black or white by luminance.

### Named rules
**The two-budgets rule.** Colour goes to space identity and agent status. Anything else is neutral. If a new element wants colour, it must be one of those two.

**The space-level-only rule.** A space's hue tints the sidebar background (12% dark, 9% light) and the selected space row (30% / 24%). It never colours tabs, buttons or text. The selected tab is a neutral paper card.

**The red-is-a-request rule.** Signal red means "you are needed" or "this will destroy something". Never use it for emphasis or decoration.

## Typography

**UI font:** Geist (with system-ui fallback)
**Terminal font:** JetBrains Mono, 14px, weight 500

**Character:** a neutral grotesk for chrome so the monospace terminal output stays the loudest text on screen.

### Hierarchy
- **Heading** (600, 15px): the current space name at the top of the sidebar. Once per screen.
- **Title** (500, 13px): tab titles, switcher rows, pane header titles.
- **Body** (400, 12px): space rows, file names, inputs, buttons.
- **Label** (500, 11px): status chips, section headings ("Tabs", "Needs you"), counts, hints.
- **Micro** (500, 10px): keycaps, panel tile labels, tile initials.

Allowed sizes: 9, 10, 11, 12, 13, 14, 15. No fractional sizes.

### Named rules
**The terminal-is-loudest rule.** No chrome text is larger than 15px. The agent output is what the person reads.

## Layout

A row: sidebar (default 325px, folds to a 44px rail), the work column (active tab's panes with a 32px pane header), and an optional right panel stack (Files, Changes) plus the Boards column. An inbox strip sits under the tabs.

Spacing steps: 2, 4, 6, 8, 10, 12 px. Rows inside a list use a gap of 1–2px; sections are separated by 8–16px. The sidebar pads 12px horizontally; lists pad 6–8px.

Row heights: 34px tab rows, 32px space rows, 40px switcher rows, 28px list rows (Changes, Boards meta), 20px chips.

## Elevation & Depth

Flat by default. Depth comes from tone: linen chrome, white paper for content and the selected tab, canvas behind cards. Borders are 1px hairlines. Shadows appear only on floating things: switchers, the palette and popovers use the large shadow, drawn by Herdr's overlay frame.

### Named rules
**The tone-not-shadow rule.** A resting surface never gets a shadow. If something needs to stand out at rest, give it paper on linen, not a shadow.

## Shapes

Gently rounded, never pill-shaped containers. Radii: 4px (keycaps, space tiles in lists), 6px (buttons inside panels, tiles, list rows in Changes), 8px (rows, cards, inputs, primary buttons), 12px (floating panels). Status chips and count badges are fully round. Space marks are rounded squares with one or two initials, never circles, except the 6px dot inside a blocked chip.

## Components

### Sidebar rows
Quiet until selected.
- **Shape:** 8px radius, 34px tall (tabs) or 32px (spaces), 8px horizontal padding, 8px gap.
- **Default:** stone-muted text, no fill. **Hover:** hover wash, ink text.
- **Selected tab:** paper fill, ink text, title weight 500.
- **Selected space:** space hue mixed into linen, semibold.
- **Blocked:** red at 8% fill with a 40% red hairline, on top of any selection.
- Trailing slot: status chip, then keycap (`⌘1`), close button on hover.

### Status chips (`status.js`)
- **Needs you:** filled signal red, paper text, a 6px paper dot, "Needs you", 20px tall, fully round.
- **Working:** no fill; the trailed spinner (`mods/daily-side/spinner.svg`, 1000ms per turn) in amber plus elapsed time ("4m").
- **Done:** unread news. A filled 7px dot in the theme's `done` colour, the partner of idle's hollow ring, plus "Done" when not compact. The row's name turns foreground and medium (tabs) or semibold (spaces), like an unread mail. Spaces show the dot without a count. Needs you wins: a space with a blocked agent shows only the red chip.
- **Idle:** a hollow 7px ring in idle stone.
- Compact variants drop the label. Every surface must render status through this module.

### Switchers (tab and space)
- **Panel:** popover background, 12px radius, 6px padding, 2px row gap, hairline border, large shadow.
- **Rows:** 40px, 8px radius; a 22px space tile, a 124px space-name column, then the tab or activity, then a status chip.
- **Keyboard row:** the theme's `selected` wash, no outline. The shown tab carries a dim "current" label.
- **Footer:** one 11px dim sentence in plain words ("Hold Ctrl and press Tab to move · let go to open").

### Buttons
- **Primary:** ink fill, paper text, 32px, 8px radius, 14px padding (Commit).
- **Danger confirm:** the primary turns signal red with "Click again: …" for 4 seconds before a destructive or large action.
- **Outline:** paper fill, input-stroke hairline, 26px, 6px radius (Link a Jira project…).
- **Disabled:** paper fill with an input-stroke outline and muted text, never a pale grey block.

### Inputs
32px, 8px radius, 1px hairline; the border turns verdigris while typing. Errors show 11px signal-red text below.

### Cards (Boards)
Paper on linen, hairline border, 8px radius, 8×10px padding; a meta line (11px dim) and a title (12px, 500). Status tags are fully round, tinted 12% in their own colour.

### Changes list
Files grouped by folder: a 28px header with chevron, folder icon, the last two path segments (full path on hover), file count and +/− totals; files indented 20px beneath it showing only their name. Over 8 folders, all start folded except the open file's. Over 200 visible rows the list virtualizes. A 30px header names the open file above its diff.

### Panel tiles (sidebar favourites)
Four equal tiles in a well: a 16px icon over a 10px label (Boards, Files, Changes, More). Active: hover-wash fill plus hairline.

## Do's and Don'ts

### Do:
- **Do** render every agent status through `statusChip` / `spinner` from `status.js`, and keep its copies identical.
- **Do** take colours from `theme()` names; hex only for space hues and profile colours.
- **Do** show the shortcut on every navigable row.
- **Do** use plain words in hints and empty states ("This folder has no GitHub remote yet").
- **Do** require a second click before committing more than 50 files or deleting.

### Don't:
- **Don't** use a space's hue below the space level (tabs, buttons, text).
- **Don't** put a shadow on a resting surface.
- **Don't** use fractional text sizes or radii outside 4/6/8/12/full.
- **Don't** use emoji or Unicode glyphs (✋, ✓) as status icons; use the SVGs.
- **Don't** add outlines to selected rows; selection is a fill.
- **Don't** name the profile anywhere but the sidebar footer.
