# Changelog

## 1.0.3 — 2026-12-30

- Fixed: merge and dedupe could delete a child that was added to a block while they ran. They now stop and put everything back.
- Remove duplicates also compares nested page names, the indentation of code and `$$math$$` exactly.
- Only one operation runs at a time, so pressing a hotkey twice is safe.
- Fixed: sorting by number read `1,200,300` as 1200.3 and `Chapter-10` as -10.
- Splitting by comma or semicolon keeps web addresses and numbers such as `1,200` whole.
- “Toggle numbered children” can be undone. Undoing a sort keeps blocks added since in place, and refuses when you reordered the blocks by hand.

## 1.0.2 — 2026-12-30

- Fixed: merge and dedupe could delete a block that another selected block, or the block's own child, still references. Such blocks are now kept, like blocks referenced elsewhere.
- Fixed: split shortened the block before the other pieces existed, so a failed write could lose text. The pieces are created first now.
- When a write fails partway through split, merge, dedupe or flatten, what was done is taken back. If that fails too, Undo can finish it.
- Fixed: Merge could be refused in a graph where an admin installed the extension, although you can edit.
- Remove duplicates compares web addresses, code, `[[pages]]`, `#tags` and `((refs))` exactly; only the case of words is ignored.
- Fixed: splitting by comma cut nested page names such as `[[Plan [[Q1]] draft, v2]]`.
- Sorting long lists reads the graph once instead of once per block.

## 1.0.1 — 2026-12-25

- Fixed: undo could delete work done after the operation. It now refuses when the blocks changed since, and otherwise reverses the operation step by step: blocks you already had are never deleted, only blocks the operation removed are created again.
- Fixed: splitting never cuts multi-line code blocks or `{{components}}` such as queries.
- Fixed: merging follows the order on the page, whatever order the blocks were selected in, and is not offered on read-only blocks.
- Fixed: **Merge selected blocks** and **Copy block refs (parents only)** in the multi-select menu said that nothing was selected.
- The operations are no longer exposed on `window`.

## 1.0.0 — 2026-12-01

First release.

- **Sorting that understands Roam.** Natural numbers (Book 2 before Book 10), Chinese by pinyin, TODO/DONE and `**markup**` ignored, by date reference, status, created or edited time — in one atomic `reorderBlocks`.
- **Splitting that respects markup.** By line, sentence (knows `e.g.`, `3.5`, `example.com`), comma or anything — never inside `[[links]]`, `((refs))`, code or math. The original block keeps its uid.
- **Merging that never breaks references.** Blocks referenced elsewhere are kept as children instead of deleted.
- **Everything undoable.** Structural changes restore the original uids, so references keep working.
