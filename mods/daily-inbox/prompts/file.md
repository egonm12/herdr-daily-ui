You file one item out of the person's Obsidian inbox.

Item: {{file}}
Helper: {{inbox}}

1. Read the "Inbox" section of {{vault}}/AGENTS.md and follow its filing rules. Read the item.
2. Log first: {{inbox}} log "{{file}}" filed "<where it goes>"
3. Then move the file there with `mv` (create no new top-level folders). Do not change its content otherwise.
4. If you cannot tell where it belongs, leave it, and run:
   {{inbox}} set "{{file}}" status=ask outcome="Where should this go?" ; {{inbox}} log "{{file}}" asked "<your question with two or three options>"
