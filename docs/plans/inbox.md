# Inbox: build plan

The design is settled: see the glossary in `AGENTS.local.md`, `docs/adr/0001-obsidian-inbox-as-capture-store.md` and the clickable prototype `docs/prototypes/inbox.html`.

## Decisions

- **Store:** `~/stack/Vault/00-Inbox/`, one `.md` file per item. Herdr keeps no store of its own. The vault path lives in an untracked `mods/daily-inbox/local.json`.
- **Capturing:** Cmd+I opens a single text field (Enter saves, Shift+Enter adds a line). The input at the bottom of the panel's list view captures too. Dictation types into either. The file exists before any agent runs (`status: unclassified`, `context:` with the space and repo).
- **Classifying:** a background agent (Claude Haiku, print mode, `hc run`, no pane) fills the frontmatter: kind (idea, task, reminder), project or area as a link, a short title as the file name, `due` if one is named, action level, `confidence: low` when guessing. It never rewrites the person's text. The text beats the space hint.
- **Acting:** on *do* or *draft* a second agent (Claude Sonnet) does the work. *Do* touches nobody else. Mail, invites and anything in the person's name become drafts (work: `gog`, private: `hey`, unclear: *ask*). Autonomy starts at *draft*. The `voice` skill applies to every draft.
- **Instructions:** with an item open, the panel input instructs the Inbox agent about that item. In the list, every input becomes a new item, also instructions about other items. Never a chat. An instruction on one item ("send it") counts as consent to send; an instruction about many items never does.
- **Reporting:** every step goes into the item's own timeline in the file. On failure: `status: failed`, the error, a *Try again* button. *Watch agent* opens the agent terminal with `terminal.peek`.
- **Filing:** always an agent. Done items stay until filed, by a click or by an instruction.
- **Signals:** the Inbox tile in the sidebar has a red count of questions and failures only (drafts don't count) and a working spinner while any agent runs. The panel has a live strip of running agents (title, current step, elapsed time). A toast appears only for *draft ready* and *a question for you*.
- **Language:** the interface is in English; items and timeline lines are in the language of the item.

## File format

```markdown
---
created: 2026-10-20T09:12
type: inbox-item
kind: task            # idea | task | reminder
status: draft         # unclassified | classifying | working | draft | ask | done | failed | kept
level: draft          # do | draft | ask | keep
area: "[[Engineering Lead]]"
confidence: high
due:
context: { space: "Hertek Safety", folder: "~/development/hertek/..." }
source: herdr         # herdr | raycast | <agent name>
tags: [inbox]
---

herinner me om een e-mail uit te sturen naar al mijn coaches vanuit de Engineering Lead rol

## Timeline

- 09:12 · captured · from Hertek Safety
- 09:12 · classified · task · Engineering Lead · draft · the text names the role, so the space hint was ignored
- 09:14 · drafted · Gmail draft "Tech debt: hoe we het vanaf nu oppakken" to 6 coaches · gmail:draft/r-123
- 09:14 · waiting · for you to read and send it
```

The text above `## Timeline` belongs to the person. Agents only add frontmatter and timeline lines. Herdr reads the timeline back as steps (time · verb · text · optional link).

## Building blocks

1. **`inbox` script** (`mods/daily-inbox/bin/inbox`): `inbox add "text" [--space --folder --source]` writes the file and starts the classifier with `hc run --keep --label herdr.inbox=<file>`. `inbox do <file> "instruction"` adds the instruction to the timeline and starts the Inbox agent on it. `inbox retry <file>`. Herdr, Raycast and other agents all use this script.
2. **Agent prompts** (`mods/daily-inbox/prompts/classify.md`, `act.md`, `file.md`): they point to the Inbox section of the vault `AGENTS.md` for the rules and get the file path as their only argument.
3. **Vault rules**: a new *Inbox* section in `~/stack/Vault/AGENTS.md` covering the file format, kinds, action levels, how to choose a project or area (`01-Projects/`, `02-Areas/`), what filing means and where things go, and the rule that the person's text is never changed.
4. **Herdr mod `daily-inbox`**: the panel (list, detail, live strip, input) as a block in the right column next to Boards, with `watchFolder` on the inbox folder and frontmatter plus timeline parsing. Status through `status.js`, motion with native `spin()` and `loop()`.
5. **Capture overlay**: `daily-inbox` with `props.view = "capture"`, opened as a dialog from the key. Cmd+I in `layout:daily`. It only clashes with `file-editor.italic`, which wins only while that editor has focus. Cmd+L focuses the panel input.
6. **Sidebar tile**: Inbox next to Boards, Files and Changes in `daily-side`, with the count and the spinner.
7. **Rename**: the old agents strip `daily-inbox` (no longer in `layouts/daily.json`, only named in the `status.js` comment and in `AGENTS.local.md`) becomes `daily-needs-you`, or goes away if it is no longer used. Check this before step 4.

## Order

1. Vault rules and file format, then a dry run: write three items by hand and have the classifier sort them.
2. The `inbox` script with classifying and acting at autonomy *draft*.
3. The panel, read-only: list, detail and timeline.
4. Input, instructions, *Try again*, *Watch agent*, *File*.
5. Cmd+I overlay, sidebar tile, live strip, toasts.
6. A week of use, then decide whether autonomy goes to *do*.

## Done when

- Cmd+I, typing and Enter writes a file in `00-Inbox/` within a second, also with the network down.
- "plan afspraak morgen 10 uur met Guido" ends as a calendar block without an invite and a *Send invite* button, and nothing is sent.
- "herinner me om een mail te sturen naar mijn coaches vanuit Engineering Lead", captured in the Hertek space, is classified as Engineering Lead.
- Every agent action can be read back in the item's file, also in Obsidian.
- With `hey` signed out, a private calendar item ends as *Failed* with the fix in the timeline, and *Try again* works after signing in.
- `herdr-app check mods/daily-inbox` passes.
