# Changelog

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
