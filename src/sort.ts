/**
 * Sort keys for children. Stable: equal keys keep their order; blocks without a key
 * (no number, no date…) go last in their original order.
 */
import { parseDnpTitle } from "./core/dates";
import type { BlockInfo } from "./core/graph";
import { parseRefs, taskState, visibleText } from "./core/roam-syntax";

export const SORT_KINDS = ["az", "za", "number", "date", "status", "created", "edited", "reverse", "shuffle"] as const;
export type SortKind = (typeof SORT_KINDS)[number];

const collator = new Intl.Collator(["zh-Hans-u-co-pinyin", "en"], { numeric: true, sensitivity: "base" });

/** The first number: 1,200,300 has thousands separators, 3,5 a decimal comma, and the hyphen in Chapter-10 is no minus. */
const firstNumber = (text: string): number | null => {
  const plain = visibleText(text).replace(/(?<![\d.,])[1-9]\d{0,2}(?:,\d{3})+(?![\d,])/g, (n) => n.replace(/,/g, ""));
  const match = /(?:(?<![\p{L}\p{N}_)\]])-)?\d+(?:[.,]\d+)?/u.exec(plain);
  return match ? Number(match[0].replace(",", ".")) : null;
};

const firstDate = (text: string): number | null => {
  for (const title of parseRefs(text).pages) {
    const date = parseDnpTitle(title);
    if (date) return date.getTime();
  }
  return null;
};

export function sortedUids(children: BlockInfo[], kind: SortKind, ignoreMarkup = true, random: () => number = Math.random): string[] {
  const indexed = children.map((block, index) => ({ block, index }));
  if (kind === "reverse") return indexed.reverse().map((x) => x.block.uid);
  if (kind === "shuffle") {
    const list = indexed.map((x) => x.block.uid);
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }
  const text = (b: BlockInfo) => (ignoreMarkup ? visibleText(b.string) : b.string);
  const key = (b: BlockInfo): string | number | null => {
    switch (kind) {
      case "az":
      case "za":
        return text(b).trim() || null;
      case "number":
        return firstNumber(b.string);
      case "date":
        return firstDate(b.string);
      case "status": {
        const state = taskState(b.string);
        return state === "todo" ? 0 : state === "done" ? 2 : 1;
      }
      case "created":
        return b.createTime;
      case "edited":
        return b.editTime;
    }
  };
  const keyed = indexed.map((x) => ({ ...x, key: key(x.block) }));
  const present = keyed.filter((x) => x.key !== null);
  const missing = keyed.filter((x) => x.key === null);
  present.sort((a, b) => {
    const cmp = typeof a.key === "number" && typeof b.key === "number" ? a.key - b.key : collator.compare(String(a.key), String(b.key));
    return (kind === "za" ? -cmp : cmp) || a.index - b.index;
  });
  return [...present, ...missing].map((x) => x.block.uid);
}
