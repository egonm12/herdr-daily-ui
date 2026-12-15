# Session panel

Inspired by Jan-Kees van Woerden's Herdr timeline plugin (x.com/jankeesvw/status/2131103206751305771). Terms are defined in the glossary in `AGENTS.local.md` (Session, Turn, Pause, Summary, Shot, Comparison).

## Placement

- New mod `daily-session`, a new child `session` of the `panel-body` stack in `layouts/daily.json`, next to files, changes, branch, inbox and search.
- It always follows the focused agent (`focused()`).
- Opened by a key in `keys.json` under `layout:daily` and a button in the folded rail of `daily-side`, the same way Files and Changes open.
- Tabs inside the panel: **Session** (summary and timeline) and **Shots** (every shot of the project).

## Data source

- Only pi transcripts. The terminal's label `pi.session=<path>` (set by `~/.pi/agent/extensions/herdr-session-label.ts`) gives the JSONL file. Read the labels from `terminals()`.
- No label: a quiet empty state, "Deze agent heeft nog geen sessielabel. Start pi opnieuw of typ /reload." Never guess by cwd: several agents share one cwd.
- Show only the active path: follow `parentId` back from the last entry. Abandoned branches are dropped. A `compaction` entry becomes one line, "Gesprek samengevat".
- Title: the last `session_info.name`.
- Reload the file when it changes (`watchFolder` on its folder, debounced).

## Summary card

- Lines: goal, where it stands now, next step. Then chips for PR numbers, GitHub issues and Jira keys (`[A-Z]+-\d+`), then shared links with the time they were shared (host in foreground, path in muted).
- Language: the language of the person's first prompt.
- Written by `pi -p --no-session --no-tools --model anthropic/claude-haiku-5-5`. If that fails with a usage or rate-limit error, fall back at once to `--model openai-codex/gpt-6-luna --thinking low`; don't wait for retries. Both were tested working (about 4 s and 8 s).
- The prompt asks for JSON (`goal`, `now`, `next`, `refs`, `links`); parse defensively.
- Runs at most once per 3 new person prompts, and only while the panel is visible. A refresh button forces it.
- Cache in `localStorage` keyed by session file: the summary and the number of person prompts it was based on.

## Timeline

- Newest turn at the top, "Now" with the current time first.
- Each turn is one line: who ("Jij"/"You" in foreground, the agent in muted), time, the first line of the text, and "+N" for further agent messages in the same turn. A click expands the full text. No jump to the terminal.
- A pause (10 minutes or more between turns) is drawn as a zigzag with the duration, like "(26m)".
- A rail on the left with time marks. Segments: amber while the agent worked, signal red only for an open question (the agent's last turn while its status is blocked), neutral otherwise. Day headings ("Vandaag", "Gisteren", a date).
- Shots of this session appear in the timeline at their time: thumbnail, time, title, note.

## Shots

- Location: `<repo-root>/.screenshots/` (the cwd when not a repo). `.screenshots/` is in the global gitignore.
- Each shot is `YYYY-MM-DD-HHMM-<slug>.png` with a `.md` next to it: front matter `title`, `session` (`$PI_SESSION_ID`), optional `keep: true`, and a one-sentence note as the body.
- The `screenshots` skill (`~/.agents/skills/screenshots/SKILL.md`) tells agents this, referenced from `~/AGENTS.md`.
- The timeline shows shots whose `session` matches; the Shots tab shows all shots of the project, newest first.
- Click: open large in a dialog overlay. Right-click: Toon in Finder, Kopieer pad, Bewaar (sets `keep: true`).
- Comparison: select two shots (click and Cmd-click), then Vergelijk. When exactly two shots share a title apart from "before"/"after", suggest them. The comparison is a dialog: title and both times on top, a slider dragged with the mouse or moved with ←/→, a swap button, Esc closes.
- Cleanup: at most once a day, for the project the panel shows. A shot goes when its session transcript has not been modified for 30 days, or the transcript is gone. Shots without `session` use their own date. `keep: true` never goes.

## Look

Stay inside `DESIGN.md`: tone instead of shadow (the summary card is a `raised` surface without border), status colours through `status.js`, SVG icons, text at or under 13 px, theme names for colours.

## Done when

- `herdr-app check mods/daily-session` passes.
- With the panel open on a labelled pi agent, the timeline shows its turns, newest first, with pauses.
- The summary appears within about 10 s and survives an app restart without rerunning.
- A shot saved by an agent following the skill shows in the timeline and the Shots tab; two shots open in the comparison and the slider moves with ←/→.
- An unlabelled agent shows the empty state.
