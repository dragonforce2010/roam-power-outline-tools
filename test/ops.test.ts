import { beforeEach, describe, expect, it, vi } from "vitest";
import { OutlineOps, topLevel } from "../src/ops";
import { FakeGraph } from "./shared/fake-graph";

let g: FakeGraph;
let ops: OutlineOps;

beforeEach(() => {
  g = new FakeGraph();
  ops = new OutlineOps(g);
});

describe("sort with undo (AC-2, AC-8)", () => {
  it("sorts in one reorder and undo puts the original order back", async () => {
    const p = g.page("Reading list", ["Zen", ["notes"], "apple", "Mango"]);
    const writes = g.writes.length;
    expect(await ops.sort(p, "az")).toBe(true);
    expect(g.childTexts(p)).toEqual(["apple", "Mango", "Zen"]);
    expect(g.writes.slice(writes)).toEqual([`reorder ${p}`]);
    expect(await ops.sort(p, "az")).toBe(false);
    await ops.undo();
    expect(g.childTexts(p)).toEqual(["Zen", "apple", "Mango"]);
  });

  it("retries once when the children changed under it", async () => {
    const p = g.page("P", ["b", "a"]);
    const real = g.reorderChildren.bind(g);
    const spy = vi.spyOn(g, "reorderChildren").mockImplementationOnce(async () => {
      await g.createBlock(p, "last", { string: "c" });
      throw new Error("reorderBlocks: blocks must list every current child exactly once");
    });
    spy.mockImplementation(real);
    expect(await ops.sort(p, "az")).toBe(true);
    expect(g.childTexts(p)).toEqual(["a", "b", "c"]);
  });
});

describe("split (AC-3)", () => {
  it("keeps the first sentence in the block (same uid) and adds siblings; undo restores", async () => {
    const p = g.page("P", ["Hello world. How are you? 很好。", "after"]);
    const uid = g.children(p)[0].uid;
    expect(await ops.split(uid, "sentences", "siblings")).toBe(3);
    expect(g.childTexts(p)).toEqual(["Hello world.", "How are you?", "很好。", "after"]);
    expect(g.children(p)[0].uid).toBe(uid);
    await ops.undo();
    expect(g.childTexts(p)).toEqual(["Hello world. How are you? 很好。", "after"]);
    expect(g.children(p)[0].uid).toBe(uid);
  });

  it("can split into children", async () => {
    const p = g.page("P", ["milk, eggs, bread", ["existing child"]]);
    const uid = g.children(p)[0].uid;
    await ops.split(uid, "comma", "children");
    expect(g.textOf(uid)).toBe("milk");
    expect(g.childTexts(uid)).toEqual(["eggs", "bread", "existing child"]);
  });
});

describe("merge (AC-4, AC-7)", () => {
  it("merges into the first block and moves children under it", async () => {
    const p = g.page("P", ["one", ["1a"], "two", ["2a"], "three", "four"]);
    const [a, b, c] = g.children(p).map((x) => x.uid);
    expect(await ops.merge([a, b, c], " ", false)).toEqual({ merged: 2, keptAsChildren: 0 });
    expect(g.childTexts(p)).toEqual(["one two three", "four"]);
    expect(g.childTexts(a)).toEqual(["1a", "2a"]);
    await ops.undo();
    expect(g.childTexts(p)).toEqual(["one", "two", "three", "four"]);
    expect(g.childTexts(b)).toEqual(["2a"]);
  });

  it("refuses to delete referenced blocks unless asked to keep them as children", async () => {
    const p = g.page("P", ["one", "two"]);
    const [a, b] = g.children(p).map((x) => x.uid);
    g.page("Elsewhere", [`see ((${b}))`]);
    await expect(ops.merge([a, b], " ", false)).rejects.toThrow("referenced:1");
    expect(await ops.merge([a, b], " ", true)).toEqual({ merged: 0, keptAsChildren: 1 });
    expect(g.textOf(a)).toBe("one");
    expect(g.childTexts(a)).toEqual(["two"]);
    expect(g.block(b)).not.toBeNull(); // the reference still resolves
  });
});

describe("dedupe, flatten, numbering, copy refs (FR-4..FR-6a, AC-5)", () => {
  it("removes duplicates, merging their children; referenced duplicates stay", async () => {
    const p = g.page("P", ["Apple", "apple ", ["kid"], "Pear", "APPLE"]);
    const dupRef = g.children(p)[3].uid;
    g.page("E", [`((${dupRef}))`]);
    expect(await ops.dedupe(p)).toEqual({ removed: 1, keptReferenced: 1 });
    expect(g.childTexts(p)).toEqual(["Apple", "Pear", "APPLE"]);
    expect(g.childTexts(g.children(p)[0].uid)).toEqual(["kid"]);
    await ops.undo();
    expect(g.childTexts(p)).toEqual(["Apple", "apple ", "Pear", "APPLE"]);
  });

  it("flattens descendants depth-first and undo nests them again", async () => {
    const p = g.page("P", ["root", ["a", ["a1", ["a1x"]], "b"]]);
    const root = g.children(p)[0].uid;
    expect(await ops.flatten(root)).toBe(4);
    expect(g.childTexts(root)).toEqual(["a", "a1", "a1x", "b"]);
    await ops.undo();
    expect(g.childTexts(root)).toEqual(["a", "b"]);
    expect(g.childTexts(g.children(root)[0].uid)).toEqual(["a1"]);
  });

  it("toggles the native numbered view instead of writing numbers", async () => {
    const p = g.page("P", ["list", ["x"]]);
    const uid = g.children(p)[0].uid;
    expect(await ops.toggleNumbered(uid)).toBe(true);
    expect(g.block(uid)?.viewType).toBe("numbered");
    expect(g.childTexts(uid)).toEqual(["x"]);
  });

  it("keeps only top-level selected blocks for parent-only refs", () => {
    const parents: Record<string, string[]> = { a: [], a1: ["a"], b: [], b1: ["b"] };
    expect(topLevel(["a", "a1", "b1"], (u) => parents[u])).toEqual(["a", "b1"]);
  });

  it("keeps at most 20 undo steps", async () => {
    const p = g.page("P", ["b", "a"]);
    for (let i = 0; i < 25; i++) await ops.sort(p, i % 2 ? "za" : "az");
    expect(ops.undoStack.length).toBe(20);
  });
});
