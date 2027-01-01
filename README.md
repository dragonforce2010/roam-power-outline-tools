# Roam Power Outline Tools

**Messy list? Sort it A to Z, by date or by to-do status. Split a paragraph into blocks, merge blocks, remove duplicates. Changed your mind? Undo.**

![Roam Power Outline Tools](https://raw.githubusercontent.com/dragonforce2010/roam-power-outline-tools/main/docs/media/market.gif)

- 🔤 **Sorts the way you would.** Book 2 comes before Book 10.
- ✂️ **Splits a paragraph into blocks** without cutting through links or code.
- 🧩 **References survive.** Blocks used elsewhere are never deleted by a merge.

[简体中文说明](https://github.com/dragonforce2010/roam-power-outline-tools/blob/main/README.zh-CN.md)

## The details

- **Sorting that understands Roam.** Natural numbers (Book 2 before Book 10), Chinese by pinyin, TODO/DONE and `**markup**` ignored, by date reference, status, created or edited time — in one atomic `reorderBlocks`.
- **Splitting that respects markup.** By line, sentence (knows `e.g.`, `3.5`, `example.com`), comma or anything — never inside `[[links]]`, `((refs))`, `{{components}}`, code (inline or multi-line blocks) or math. The original block keeps its uid.
- **Merging that never breaks references.** Blocks referenced elsewhere are kept as children instead of deleted.
- **Safe undo.** Undo reverses the operation instead of rebuilding your blocks, so uids and references keep working. If the blocks changed since, it refuses and leaves them alone.

## Install

1. In Roam, open **Roam Depot** from the left sidebar.
2. Search for **Roam Power Outline Tools** and click **Install**.
3. Settings live under **Settings → Roam Power Outline Tools**.

## Using it

1. Right-click a bullet → Extensions → **Outline Tools: Sort children…** (or A → Z directly), **Split block…**, **Remove duplicate children**, **Flatten children**.
2. Select blocks → multi-select menu → **Merge selected blocks** or **Copy block refs (parents only)**.
3. Type `/Sort children` in a block.

![Roam Power Outline Tools](https://raw.githubusercontent.com/dragonforce2010/roam-power-outline-tools/main/docs/media/hero.png)

## Commands

- Outline Tools: Sort children of focused block…
- Split focused block…
- Merge selected blocks
- Copy block refs of selection (parents only)
- Undo last operation

## Settings

- Sort by visible text (ignore markers)
- Split pieces become siblings / children
- Merge joins with a space / line break
- Language

## Privacy and data

Writes only when you run an operation; no network access.

## Known limitations

- Chinese collation sorts Han characters (by pinyin) before Latin letters.
- Undo history keeps the last 20 operations until Roam reloads. It is cleared when an undo is refused because the blocks changed.
- Undoing a merge or a dedupe creates the removed blocks again: same uid, text and formatting, but a new creation time. Properties that other extensions stored on them (`:block/props`) are not restored.

## Quality

Built with Roam's own React and Blueprint (no bundled UI framework), English and 简体中文 interface, light and dark themes. Everything it adds is removed when you disable it. Tested with unit tests and an end-to-end suite in a real Roam graph.

## License

MIT © 2026 Michael Zhang (dragonforce2010)
