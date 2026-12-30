import { describe, expect, it } from "vitest";
import type { BlockInfo } from "../src/core/graph";
import { sortedUids } from "../src/sort";
import { split, splitSentences } from "../src/split";

const block = (uid: string, string: string, extra: Partial<BlockInfo> = {}): BlockInfo => ({ uid, string, order: 0, open: true, heading: null, viewType: null, textAlign: null, parentUid: "p", pageUid: "p", pageTitle: "P", childUids: [], createTime: 0, editTime: 0, createUserUid: null, ...extra });
const texts = (blocks: BlockInfo[], uids: string[]) => uids.map((u) => blocks.find((b) => b.uid === u)!.string);

describe("sorting (FR-1, AC-1, AC-9)", () => {
  it("A→Z is natural, case-insensitive and pinyin-aware; markup ignored", () => {
    const blocks = ["item 10", "item 2", "{{[[TODO]]}} **banana**", "Apple", "北京", "阿姨", "[[cherry]]"].map((s, i) => block(`b${i}`, s));
    // Chinese collation: Han characters first (ordered by pinyin), then Latin; numbers compare naturally.
    expect(texts(blocks, sortedUids(blocks, "az"))).toEqual(["阿姨", "北京", "Apple", "{{[[TODO]]}} **banana**", "[[cherry]]", "item 2", "item 10"]);
    expect(texts(blocks, sortedUids(blocks, "za"))[0]).toBe("item 10");
  });

  it("by number, date and TODO status; missing keys go last in original order", () => {
    const blocks = [block("a", "no number"), block("b", "cost 1,200.50 USD"), block("c", "cost 3.5"), block("d", "also none")];
    expect(texts(blocks, sortedUids(blocks, "number"))).toEqual(["cost 3.5", "cost 1,200.50 USD", "no number", "also none"]);
    const dated = [block("a", "later [[December 3rd, 2026]]"), block("b", "undated"), block("c", "earlier [[November 1st, 2026]]")];
    expect(texts(dated, sortedUids(dated, "date"))).toEqual(["earlier [[November 1st, 2026]]", "later [[December 3rd, 2026]]", "undated"]);
    const tasks = [block("a", "{{[[DONE]]}} x"), block("b", "note"), block("c", "{{[[TODO]]}} y"), block("d", "{{[[TODO]]}} z")];
    expect(texts(tasks, sortedUids(tasks, "status"))).toEqual(["{{[[TODO]]}} y", "{{[[TODO]]}} z", "note", "{{[[DONE]]}} x"]);
  });

  it("by created/edited time, reverse and deterministic shuffle", () => {
    const blocks = [block("a", "a", { createTime: 3, editTime: 1 }), block("b", "b", { createTime: 1, editTime: 2 }), block("c", "c", { createTime: 2, editTime: 3 })];
    expect(sortedUids(blocks, "created")).toEqual(["b", "c", "a"]);
    expect(sortedUids(blocks, "edited")).toEqual(["a", "b", "c"]);
    expect(sortedUids(blocks, "reverse")).toEqual(["c", "b", "a"]);
    expect(sortedUids(blocks, "shuffle", true, () => 0)).toEqual(["b", "c", "a"]);
  });
});

describe("splitting (FR-2, AC-3, AC-6)", () => {
  it("splits English and Chinese sentences", () => {
    expect(splitSentences("Hello world. How are you? 很好。")).toEqual(["Hello world.", "How are you?", "很好。"]);
    expect(splitSentences("第一句。第二句！第三句？")).toEqual(["第一句。", "第二句！", "第三句？"]);
  });

  it("does not split abbreviations, decimals, URLs or inside markup", () => {
    expect(splitSentences("e.g. this costs 3.5 dollars. Next one")).toEqual(["e.g. this costs 3.5 dollars.", "Next one"]);
    expect(splitSentences("See [[A. B]] and ((abc.def)) here. Done")).toEqual(["See [[A. B]] and ((abc.def)) here.", "Done"]);
    expect(splitSentences("Visit example.com today. Then rest.")).toEqual(["Visit example.com today.", "Then rest."]);
    expect(splitSentences("Use `a. b` and $$x. y$$ ok. End")).toEqual(["Use `a. b` and $$x. y$$ ok.", "End"]);
  });

  it("splits by lines and delimiters, respecting markup and Chinese punctuation", () => {
    expect(split("one\n\ntwo\n three ", "lines")).toEqual(["one", "two", "three"]);
    expect(split("milk, eggs, [[bread, sourdough]]", "comma")).toEqual(["milk", "eggs", "[[bread, sourdough]]"]);
    // Depot PR #1585: the first "]]" ended the link, so a nested page name was cut at its comma.
    expect(split("a, [[Plan [[Q1]] draft, v2]], #[[x [[y, z]], w]], b", "comma")).toEqual(["a", "[[Plan [[Q1]] draft, v2]]", "#[[x [[y, z]], w]]", "b"]);
    expect(split("a [[never closed, b", "comma")).toEqual(["a [[never closed", "b"]);
    expect(split("苹果，香蕉，橙子", "comma")).toEqual(["苹果", "香蕉", "橙子"]);
    expect(split("a | b | c", "custom", "|")).toEqual(["a", "b", "c"]);
  });
});

// Depot PR #1585: "By line" and "By sentence" cut multi-line code blocks into pieces.
describe("splitting around code blocks and components (PR #1585)", () => {
  const code = "```python\ndef f(x):\n    if x: return 1. \n\n    return a, b; c\n```";
  const query = "{{[[query]]: {and: [[a]]\n {or: [[b]] [[c, d]]}}}}";

  it.each(["lines", "sentences", "comma", "semicolon"] as const)("never cuts fenced code or a {{component}} (%s)", (mode) => {
    expect(split(code, mode)).toEqual([code]);
    expect(split(query, mode)).toEqual([query]);
  });

  it("splits the text around them", () => {
    expect(split(`Intro line\n${code}\nAfter. Done.`, "lines")).toEqual(["Intro line", code, "After. Done."]);
    expect(split(`Intro line\n${code}\nAfter. Done.`, "sentences")).toEqual(["Intro line", code, "After.", "Done."]);
    expect(split(`one\n${query}\ntwo`, "lines")).toEqual(["one", query, "two"]);
    expect(split("{{[[TODO]]}} buy milk, eggs", "comma")).toEqual(["{{[[TODO]]}} buy milk", "eggs"]);
  });

  it("treats an unclosed code block as code to its end, and stray braces as text", () => {
    expect(split("text\n```js\na\nb", "lines")).toEqual(["text", "```js\na\nb"]);
    expect(split("a {{ b\nc", "lines")).toEqual(["a {{ b", "c"]);
  });
});

// Depot PR #1585, follow-ups after approval.
describe("numbers and addresses (PR #1585)", () => {
  it("sorts numbers with several separators, and hyphens that are no minus", () => {
    const order = (...all: string[]) => {
      const blocks = all.map((s, i) => block(`b${i}`, s));
      return texts(blocks, sortedUids(blocks, "number"));
    };
    expect(order("1,200,300 views", "5,000", "3,5 kg", "-2 degrees", "12345,678")).toEqual(["-2 degrees", "3,5 kg", "5,000", "12345,678", "1,200,300 views"]);
    expect(order("Chapter-10", "Chapter-2", "第-3章", "Chapter 1")).toEqual(["Chapter 1", "Chapter-2", "第-3章", "Chapter-10"]);
  });

  it("splitting by comma keeps bare addresses and numbers whole", () => {
    expect(split("map https://maps.example.com/@48.85,2.35,12z, then 1,200 steps, 1,200,300.5 views", "comma")).toEqual(["map https://maps.example.com/@48.85,2.35,12z", "then 1,200 steps", "1,200,300.5 views"]);
    expect(split("https://a.io/x,https://b.io/y, https://c.io", "comma")).toEqual(["https://a.io/x", "https://b.io/y", "https://c.io"]);
    expect(split("1,2,3", "comma")).toEqual(["1", "2", "3"]);
    expect(split("eggs,1,200,3", "comma")).toEqual(["eggs", "1", "200", "3"]);
    expect(split("https://a.io/?a=1;b=2; end", "semicolon")).toEqual(["https://a.io/?a=1;b=2", "end"]);
  });
});
