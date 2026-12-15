# Herdr daily

A personal layout for the [Herdr app](https://herdr.dev): a sidebar of spaces grouped into profiles, an inbox of agents that need you, Ctrl+Tab switchers for tabs and spaces, a Files and Changes panel, and a Boards column with your pull requests and Jira issues.

## What's in here

| Path | What it is |
|---|---|
| `layouts/daily.json` | the layout (title "Daily") |
| `themes/daily-light.json`, `themes/daily-dark.json` | warm stone neutrals with a verdigris accent |
| `mods/daily-side` | the sidebar: spaces, profiles, panel toggles (a clone of the shipped `sheet-side`) |
| `mods/daily-inbox` | agents that are blocked or done |
| `mods/daily-boards` | per-space kanban of your PRs, PRs awaiting your review and assigned Jira issues |
| `mods/daily-switcher`, `mods/daily-switcher-back` | Ctrl+Tab tab switcher (forward and back) |
| `mods/daily-spaces`, `mods/daily-spaces-back` | space switcher |
| `mods/daily-file-explorer`, `mods/daily-changes` | Files and Changes panels |
| `mods/daily-pane` | pane headers (a clone of the shipped `sheet-pane`) |
| `mods/daily-confirm`, `mods/daily-worktree` | dialogs |
| `keys.json` | key bindings; the `layout:daily` and `mod:daily-*` sections belong to this layout |
| `DESIGN.md` | the design system: colours, type scale, status chips |
| `tests/` | `node --test tests/daily-profiles.test.mjs` |

## Install

This repository has the same shape as a Herdr home folder (`~/.config/herdr-app`): its `.gitignore` tracks only the daily files, so you can clone it into an existing Herdr home. Or copy the files by hand:

1. Copy `layouts/daily.json` to `~/.config/herdr-app/layouts/`, `themes/*.json` to `~/.config/herdr-app/themes/` and each folder in `mods/` to `~/.config/herdr-app/mods/`.
2. Merge the sections of `keys.json` into `~/.config/herdr-app/keys.json`.
3. Run `herdr-app check ~/.config/herdr-app/mods/<name>` for each mod.
4. Switch to it: `herdr-app do layout.switch --name daily`.

## Feature flags

Unfinished features ship switched off. Each one is a switch under Settings > Look ("Experimental: ..."), saved per machine in `settings.json` under `layouts.daily.flag_<id>`:

- `flag_inbox`: the Inbox panel and capture with Cmd+I.
- `flag_boards`: the Boards column.

To add a flag, declare a `flag_<id>` switch with `"default": false` in `layouts/daily.json` (use `set.off` to hide its blocks), add it to `FLAGS` in `mods/daily-side/flags.js` and guard its entry points with `flag(id)`. `node --test tests/` checks that every flag ships off.

## Requirements and notes

- Boards uses the `gh` CLI for pull requests. Jira issues use the `jira` CLI, run through [`fnox`](https://github.com/jdx/fnox) for the API token, and only for the site in the Jira CLI's own config. Set a space's sources under Spaces > Boards. For spaces without a Jira site, put a default in the untracked `mods/daily-boards/local.json`: `{ "jiraSite": "https://company.atlassian.net" }`.
- The layout has two optional blocks, hidden until their mods are installed: `skillshare-panel` (`skillshare`) and `travel-strip` (`travel-home`). Files opens files in a `file-editor` mod pane, which is not part of this repository.
- Profiles: the copies of `profile.js` and `status.js` in the mods must stay identical.

## License

MIT, see `LICENSE`. The file icons in `mods/daily-file-explorer/icons` have their own MIT license.
