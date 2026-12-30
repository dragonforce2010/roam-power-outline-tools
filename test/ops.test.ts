import { beforeEach, describe, expect, it, vi } from "vitest";
import { OutlineOps, pageOrder, PartialError, topLevel } from "../src/ops";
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

/** Everything Roam would keep about the blocks under `uid`, to prove they were not deleted and rebuilt. */
const identity = (uid: string): unknown[] => [g.nodes.get(uid), ...g.children(uid).flatMap((c) => identity(c.uid))];

// Depot PR #1585: undo deleted and rebuilt the blocks, together with everything added since.
describe("safe undo (PR #1585)", () => {
  const changed = "changed since the operation";

  it("split: refuses when a block got new children, and keeps them", async () => {
    const p = g.page("P", ["One. Two. Three."]);
    const uid = g.children(p)[0].uid;
    await ops.split(uid, "sentences", "siblings");
    g.add(uid, "an hour of notes");
    const before = JSON.stringify(g.tree(p));
    await expect(ops.undo()).rejects.toThrow(changed);
    expect(JSON.stringify(g.tree(p))).toBe(before);
    expect(await ops.undo()).toBeNull(); // the older history is dropped too
  });

  it("split: refuses when a new piece was edited, moved or referenced", async () => {
    const p = g.page("P", ["One. Two."]);
    const other = g.page("Other", ["x"]);
    const [first, x] = [g.children(p)[0].uid, g.children(other)[0].uid];
    const piece = () => g.children(p)[1].uid;
    await ops.split(first, "sentences", "siblings");
    await g.updateBlock(piece(), { string: "Two, edited." });
    await expect(ops.undo()).rejects.toThrow(changed);

    await g.updateBlock(first, { string: "Alpha. Beta." });
    await ops.split(first, "sentences", "siblings");
    await g.moveBlock(piece(), x, "last");
    await expect(ops.undo()).rejects.toThrow(changed);

    await g.updateBlock(first, { string: "Gamma. Delta." });
    await ops.split(first, "sentences", "siblings");
    g.add(other, `see ((${piece()}))`);
    await expect(ops.undo()).rejects.toThrow(changed);
    expect(g.textOf(piece())).toBe("Delta.");
  });

  it("split into children: undo removes only the new pieces and never deletes the user's block", async () => {
    const p = g.page("P", ["milk, eggs, bread", ["existing child"]]);
    const uid = g.children(p)[0].uid;
    const before = identity(p);
    await ops.split(uid, "comma", "children");
    const writes = g.writes.length;
    await ops.undo();
    expect(g.textOf(uid)).toBe("milk, eggs, bread");
    expect(g.childTexts(uid)).toEqual(["existing child"]);
    expect(g.writes.slice(writes).filter((w) => w.startsWith("create"))).toEqual([]);
    expect(g.writes.slice(writes)).not.toContain(`delete ${uid}`);
    identity(p).forEach((node, i) => expect(node).toBe(before[i]));
  });

  it("folding a block or adding blocks around it is not a change", async () => {
    const p = g.page("P", ["One. Two."]);
    const uid = g.children(p)[0].uid;
    await ops.split(uid, "sentences", "siblings");
    await g.updateBlock(uid, { open: false });
    await g.createBlock(p, "first", { string: "new above" });
    await ops.undo();
    expect(g.childTexts(p)).toEqual(["new above", "One. Two."]);
  });

  it("flatten: undo only moves blocks", async () => {
    const p = g.page("P", ["root", ["a", ["a1", ["a1x", "a1y"], "a2"], "b", ["b1"]]]);
    const root = g.children(p)[0].uid;
    const before = JSON.stringify(g.tree(root));
    await ops.flatten(root);
    const writes = g.writes.length;
    await ops.undo();
    expect(JSON.stringify(g.tree(root))).toBe(before);
    expect(g.writes.slice(writes).every((w) => w.startsWith("move"))).toBe(true);
  });

  it("flatten: refuses when a child was added since", async () => {
    const p = g.page("P", ["root", ["a", ["a1"]]]);
    const root = g.children(p)[0].uid;
    await ops.flatten(root);
    g.add(g.children(root)[1].uid, "new");
    await expect(ops.undo()).rejects.toThrow(changed);
    expect(g.childTexts(root)).toEqual(["a", "a1"]);
  });

  it("merge: undo recreates only what the merge deleted, with its formatting, and moves the rest back", async () => {
    const p = g.page("P", ["before", "one", ["1a"], "two", ["2a", ["2aa"], "2b"], "kept", ["k1"], "three", "after"]);
    const [, a, b, kept, d] = g.children(p).map((x) => x.uid);
    g.page("Elsewhere", [`see ((${kept}))`]);
    await g.updateBlock(b, { heading: 2, viewType: "numbered", textAlign: "center" });
    const before = JSON.stringify(g.tree(p));
    await ops.merge([a, b, kept, d], " ", true);
    expect(g.childTexts(a)).toEqual(["1a", "2a", "2b", "kept"]);
    const writes = g.writes.length;
    await ops.undo();
    expect(JSON.stringify(g.tree(p))).toBe(before);
    const undone = g.writes.slice(writes);
    expect(undone.filter((w) => /^(create|delete)/.test(w))).toEqual([`create ${b}`, `create ${d}`]);
  });

  it("merge: refuses when the result was edited", async () => {
    const p = g.page("P", ["one", "two"]);
    const [a, b] = g.children(p).map((x) => x.uid);
    await ops.merge([a, b], " ", false);
    await g.updateBlock(a, { string: "one two and more" });
    await expect(ops.undo()).rejects.toThrow(changed);
    expect(g.childTexts(p)).toEqual(["one two and more"]);
  });

  it("merge: refuses when the place a deleted block came from is gone", async () => {
    const p = g.page("P", ["target", "holder", ["from here"]]);
    const [a, holder] = g.children(p).map((x) => x.uid);
    await ops.merge([a, g.children(holder)[0].uid], " ", false);
    await g.deleteBlock(holder);
    await expect(ops.undo()).rejects.toThrow(changed);
    expect(g.childTexts(p)).toEqual(["target from here"]);
  });

  it("merge: a write that fails halfway loses no text", async () => {
    const p = g.page("P", ["one", "two", "three"]);
    const uids = g.children(p).map((x) => x.uid);
    await ops.merge(uids, " ", false);
    vi.spyOn(g, "createBlock").mockRejectedValue(new Error("offline"));
    await expect(ops.undo()).rejects.toThrow("offline");
    expect(g.childTexts(p)).toEqual(["one two three"]);
  });

  it("dedupe: undo moves children back, and refuses when a kept block changed", async () => {
    const p = g.page("P", ["Apple", ["own"], "apple", ["kid", ["grandkid"]], "Pear", "APPLE"]);
    const [keep, dup] = g.children(p).map((x) => x.uid);
    const before = JSON.stringify(g.tree(p));
    await ops.dedupe(p);
    const writes = g.writes.length;
    await ops.undo();
    expect(JSON.stringify(g.tree(p))).toBe(before);
    expect(g.writes.slice(writes).some((w) => w.startsWith("delete"))).toBe(false);
    expect(g.childTexts(dup)).toEqual(["kid"]);

    await ops.dedupe(p);
    g.add(keep, "new note");
    await expect(ops.undo()).rejects.toThrow(changed);
    expect(g.childTexts(keep)).toEqual(["own", "kid", "new note"]);
  });

  it("waits until the graph shows the result before remembering it", async () => {
    // Roam's writes can become visible to pull a moment after they resolve.
    const p = g.page("P", ["One. Two."]);
    const uid = g.children(p)[0].uid;
    const real = g.block.bind(g);
    const stale = real(uid)!;
    await ops.split(uid, "sentences", "siblings");
    await ops.undo();
    let reads = 0;
    vi.spyOn(g, "block").mockImplementation((id) => (id === uid && ++reads > 1 && reads < 4 ? stale : real(id)));
    await ops.split(uid, "sentences", "siblings");
    expect(reads).toBeGreaterThan(3);
    await ops.undo();
    expect(g.childTexts(p)).toEqual(["One. Two."]);
  });

  it("undoes several operations in turn", async () => {
    const p = g.page("P", ["b. a.", ["x"], "b."]);
    const before = JSON.stringify(g.tree(p));
    await ops.split(g.children(p)[0].uid, "sentences", "siblings");
    await ops.sort(p, "az");
    await ops.dedupe(p);
    expect(g.childTexts(p)).toEqual(["a.", "b."]);
    for (const label of ["dedupe", "sort", "split"]) expect(await ops.undo()).toBe(label);
    expect(JSON.stringify(g.tree(p))).toBe(before);
  });
});

// Depot PR #1585: Roam does not promise that a selection comes back in page order.
describe("selection order (PR #1585)", () => {
  it("sorts by position on the page, whatever the depth", () => {
    const p = g.page("P", ["a", ["a1", "a2"], "b", ["b1"], "c"]);
    const [a, b, c] = g.children(p).map((x) => x.uid);
    const [a1, a2] = g.children(a).map((x) => x.uid);
    const b1 = g.children(b)[0].uid;
    expect(pageOrder([c, b1, a2, a1], g)).toEqual([a1, a2, b1, c]);
    expect(pageOrder([b, a], g)).toEqual([a, b]);
  });
});

// Depot PR #1585, third review.
describe("references that survive the operation (PR #1585)", () => {
  /** Block references on the graph that point to nothing. */
  const dangling = () => g.allBlocks().flatMap((b) => [...b.string.matchAll(/\(\(([\w-]+)\)\)/g)].map((m) => m[1])).filter((uid) => !g.block(uid));

  it("merge keeps a block that another selected block references", async () => {
    const p = g.page("P", ["x", "two", "three"]);
    const [a, b, c] = g.children(p).map((x) => x.uid);
    g.set(a, { string: `see ((${b}))` });
    await expect(ops.merge([a, b, c], " ", false)).rejects.toThrow("referenced:1");
    expect(await ops.merge([a, b, c], " ", true)).toEqual({ merged: 1, keptAsChildren: 1 });
    expect(g.textOf(a)).toBe(`see ((${b})) three`);
    expect(dangling()).toEqual([]);
  });

  it("merge keeps a block that its own child or its own text references", async () => {
    const p = g.page("P", ["one", "two", ["child"], "three"]);
    const [a, b, c] = g.children(p).map((x) => x.uid);
    g.set(g.children(b)[0].uid, { string: `about ((${b}))` });
    g.set(c, { string: `three ((${c}))` });
    await expect(ops.merge([a, b, c], " ", false)).rejects.toThrow("referenced:2");
    await ops.merge([a, b, c], " ", true);
    expect(dangling()).toEqual([]);
  });

  it("merge ignores references to the children of a merged block: they are moved, not deleted", async () => {
    const p = g.page("P", ["one", "two", ["child"]]);
    const [a, b] = g.children(p).map((x) => x.uid);
    const child = g.children(b)[0].uid;
    g.page("Elsewhere", [`((${child}))`]);
    expect(await ops.merge([a, b], " ", false)).toEqual({ merged: 1, keptAsChildren: 0 });
    expect(g.childTexts(a)).toEqual(["child"]);
    expect(dangling()).toEqual([]);
  });

  it("dedupe keeps a duplicate that its own child references", async () => {
    const p = g.page("P", ["Apple", "Apple", ["kid"]]);
    const dup = g.children(p)[1].uid;
    g.set(g.children(dup)[0].uid, { string: `see ((${dup}))` });
    expect(await ops.dedupe(p)).toEqual({ removed: 0, keptReferenced: 1 });
    expect(dangling()).toEqual([]);
  });
});

describe("dedupe compares addresses, code and links exactly (PR #1585)", () => {
  it("ignores case in words only", async () => {
    const keep = ["https://youtu.be/AbC123xyz", "https://youtu.be/aBc123xyz", "run `Foo`", "run `foo`", "[[Mercury]] notes", "[[mercury]] notes", "((abcDEF123))", "((ABCdef123))", "about #Go", "about #go"];
    const p = g.page("P", [...keep, "Watch https://youtu.be/AbC123xyz", "watch  https://youtu.be/AbC123xyz"]);
    expect((await ops.dedupe(p)).removed).toBe(1);
    expect(g.childTexts(p)).toEqual([...keep, "Watch https://youtu.be/AbC123xyz"]);
  });
});

describe("a write that fails (PR #1585)", () => {
  type Write = "createBlock" | "updateBlock" | "moveBlock" | "deleteBlock";
  const WRITES: Write[] = ["createBlock", "updateBlock", "moveBlock", "deleteBlock"];
  /** Fails the nth write of any kind, once. Returns how to stop, and whether it failed. */
  const failAt = (n: number) => {
    let calls = 0;
    const originals = WRITES.map((name) => [name, g[name]] as const);
    for (const [name, write] of originals)
      (g as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
        if (++calls === n) throw new Error("offline");
        return (write as (...a: unknown[]) => Promise<unknown>).apply(g, args);
      };
    return () => (originals.forEach(([name, write]) => ((g as unknown as Record<string, unknown>)[name] = write)), calls >= n);
  };
  const setup = () => {
    g = new FakeGraph();
    ops = new OutlineOps(g);
    const p = g.page("P", ["one. two. three", ["k1", ["k2"]], "b", ["b1", "b2"], "B", ["B1"], "c"]);
    const uids = g.children(p).map((x) => x.uid);
    g.page("Elsewhere", [`((${uids[3]}))`]);
    return { p, uids };
  };
  const operations: [string, (x: ReturnType<typeof setup>) => Promise<unknown>][] = [
    ["split into siblings", ({ uids }) => ops.split(uids[0], "sentences", "siblings")],
    ["split into children", ({ uids }) => ops.split(uids[0], "sentences", "children")],
    ["merge", ({ uids }) => ops.merge(uids, " ", true)],
    ["dedupe", ({ p }) => ops.dedupe(p)],
    ["flatten", ({ p }) => ops.flatten(p)],
  ];

  it.each(operations)("%s puts everything back, whichever write fails", async (_, operate) => {
    for (let n = 1; ; n++) {
      const x = setup();
      const before = JSON.stringify(g.tree(x.p));
      const stop = failAt(n);
      const error = await operate(x).then(() => null, (e: unknown) => e as Error);
      if (!stop()) {
        expect(error).toBeNull();
        expect(n).toBeGreaterThan(2);
        return;
      }
      expect(error?.message, `write ${n}`).toBe("offline");
      expect(error).not.toBeInstanceOf(PartialError);
      expect(JSON.stringify(g.tree(x.p)), `write ${n}`).toBe(before);
      expect(ops.canUndo).toBe(false);
    }
  });

  it("split never shortens the block before the other pieces exist", async () => {
    const uid = g.children(g.page("P", ["one. two. three"]))[0].uid;
    const writes = g.writes.length;
    await ops.split(uid, "sentences", "siblings");
    expect(g.writes.slice(writes).map((w) => w.split(" ")[0])).toEqual(["create", "create", "update"]);
  });

  it("when putting back fails too, Undo can finish it later", async () => {
    const x = setup();
    const before = JSON.stringify(g.tree(x.p));
    const [move, remove] = [g.moveBlock.bind(g), g.deleteBlock.bind(g)];
    g.deleteBlock = async () => Promise.reject(new Error("offline"));
    let moves = 0;
    g.moveBlock = async (...args) => (++moves > 1 ? Promise.reject(new Error("offline")) : move(...args));
    await expect(ops.merge(x.uids, " ", true)).rejects.toBeInstanceOf(PartialError);
    expect(JSON.stringify(g.tree(x.p))).not.toBe(before);
    await expect(ops.undo()).rejects.toThrow("offline"); // still offline: the entry stays
    [g.moveBlock, g.deleteBlock] = [move, remove];
    expect(await ops.undo()).toBe("merge");
    expect(JSON.stringify(g.tree(x.p))).toBe(before);
  });

  it("an undo that fails halfway can be tried again", async () => {
    const x = setup();
    const before = JSON.stringify(g.tree(x.p));
    await ops.merge(x.uids, " ", true);
    const create = g.createBlock.bind(g);
    let creates = 0;
    g.createBlock = async (...args) => (++creates === 2 ? Promise.reject(new Error("offline")) : create(...args));
    await expect(ops.undo()).rejects.toThrow("offline");
    expect(await ops.undo()).toBe("merge");
    expect(JSON.stringify(g.tree(x.p))).toBe(before);
  });
});

// Depot PR #1585, follow-ups after approval.
describe("follow-ups (PR #1585)", () => {
  it.each(["merge", "dedupe"] as const)("%s stops when a block gets a child right before it is deleted, and loses nothing", async (name) => {
    const p = g.page("P", ["note", ["n1"], "Note", ["m1", "m2"]]);
    const [a, b] = g.children(p).map((x) => x.uid);
    const move = g.moveBlock.bind(g);
    let moves = 0;
    vi.spyOn(g, "moveBlock").mockImplementation(async (...args) => {
      await move(...args);
      if (++moves === 2) g.add(b, "written meanwhile"); // another window or device
    });
    await expect(name === "merge" ? ops.merge([a, b], " ", false) : ops.dedupe(p)).rejects.toThrow("new children");
    expect(g.childTexts(p)).toEqual(["note", "Note"]);
    expect(g.childTexts(a)).toEqual(["n1"]);
    expect(g.childTexts(b)).toEqual(["m1", "m2", "written meanwhile"]);
    expect(ops.canUndo).toBe(false);
  });

  it("dedupe compares nested links, code indentation and math exactly", async () => {
    const keep = ["[[Plan [[Q1]] Draft]]", "[[Plan [[Q1]] draft]]", "```\nif x:\n  y\n```", "```\nif x:\n    y\n```", "$$X$$", "$$x$$", "`a  b`", "`a b`"];
    const p = g.page("P", [...keep, "**Bold** words", "**bold**  words", "[Site](https://a.io/X)", "[site](https://a.io/X)", "[site](https://a.io/x)"]);
    expect((await ops.dedupe(p)).removed).toBe(2);
    expect(g.childTexts(p)).toEqual([...keep, "**Bold** words", "[Site](https://a.io/X)", "[site](https://a.io/x)"]);
  });

  it("undoing a sort keeps blocks added since in place, and refuses after reordering by hand", async () => {
    const p = g.page("P", ["c", "a", "b"]);
    await ops.sort(p, "az");
    await g.createBlock(p, 1, { string: "new" });
    expect(g.childTexts(p)).toEqual(["a", "new", "b", "c"]);
    await ops.undo();
    expect(g.childTexts(p)).toEqual(["c", "new", "a", "b"]);

    await ops.sort(p, "az");
    const [first] = g.children(p);
    await g.moveBlock(first.uid, p, "last");
    const byHand = g.childTexts(p);
    await expect(ops.undo()).rejects.toThrow("changed since the operation");
    expect(g.childTexts(p)).toEqual(byHand);
  });

  it("undoes the numbered view, and refuses when the view changed since", async () => {
    const p = g.page("P", ["One. Two.", ["x"]]);
    const uid = g.children(p)[0].uid;
    await ops.split(uid, "sentences", "siblings");
    await ops.toggleNumbered(uid);
    expect(await ops.undo()).toBe("numbered list");
    expect(g.block(uid)?.viewType).toBe("bullet");
    expect(await ops.undo()).toBe("split"); // "bullet" is the default view, not a change
    await ops.toggleNumbered(uid);
    await g.updateBlock(uid, { viewType: "document" });
    await expect(ops.undo()).rejects.toThrow("changed since the operation");
    expect(g.block(uid)?.viewType).toBe("document");
  });
});
