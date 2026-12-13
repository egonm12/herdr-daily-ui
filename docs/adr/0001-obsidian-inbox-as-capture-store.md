# Obsidian inbox as the capture store, agents act up to drafts

## Status

Accepted

## Context

The person wants to capture ideas and tasks at any moment without thinking about where they go, and wants agents to read and write the same place. They already keep an Obsidian vault whose inbox folder holds everything they still have to deal with, and agents already write to it.

## Decision

1. The Obsidian inbox folder is the only store. Herdr has no store of its own: it is a way to capture into the folder and a view of it. One Markdown file per item, with frontmatter.
2. Every captured item is classified by an agent straight away, and may be acted on in the person's name. The action level caps what it may do: anything that reaches other people becomes a draft and is never sent. Doing things without a draft is behind an Autonomy setting that starts at draft. Every agent action is recorded in the item itself.
3. The person's consent to send is a click on the item's send action, or an explicit instruction given on that one item ("send it"). An instruction given about many items at once is never consent to send.

## Alternatives considered

- A separate Herdr capture store with a "send to Obsidian" step. Rejected: the Obsidian inbox already means "to deal with", so two inboxes would split one list.
- A single list file in the vault. Rejected: the vault's convention is one file per note with frontmatter.
- Classify only, never act. Rejected: the value is in agents doing or drafting the small tasks.

## Consequences

- Herdr depends on the vault path (kept in an untracked local file).
- Agents writing to the vault follow the vault's own AGENTS.md, which gets an Inbox section.
- A wrong classification never loses an item: the file exists before any agent runs.
