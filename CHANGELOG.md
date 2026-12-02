# Changelog

## 1.0.0 — 2026-12-01

First release.

- **Sorting that understands Roam.** Natural numbers (Book 2 before Book 10), Chinese by pinyin, TODO/DONE and `**markup**` ignored, by date reference, status, created or edited time — in one atomic `reorderBlocks`.
- **Splitting that respects markup.** By line, sentence (knows `e.g.`, `3.5`, `example.com`), comma or anything — never inside `[[links]]`, `((refs))`, code or math. The original block keeps its uid.
- **Merging that never breaks references.** Blocks referenced elsewhere are kept as children instead of deleted.
- **Everything undoable.** Structural changes restore the original uids, so references keep working.
