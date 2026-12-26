/**
 * Outline operations with undo. Sorting is one atomic reorderBlocks (undo = reorder back).
 * Structural operations are undone by the reverse operation: a block the user already had is
 * never deleted, and only blocks the operation itself deleted are created again (with their
 * original uids, so block references keep working). Undo refuses when the blocks changed since.
 */
import { waitForGraph, type BlockInfo, type Graph, type Order, type TreeNode } from "./core/graph";
import { sortedUids, type SortKind } from "./sort";
import { split, type SplitMode } from "./split";

/** Where a block was before it was moved. */
interface Place {
  uid: string;
  parentUid: string;
  order: number;
}

type Entry =
  | { label: string; kind: "reorder"; parentUid: string; uids: string[] }
  | {
      label: string;
      kind: "structure";
      /** Blocks whose subtrees hold the result, and how they looked right after the operation. */
      affected: string[];
      after: string;
      /** Blocks the operation created. */
      created: string[];
      /** Blocks the operation deleted; their children were moved, not deleted. */
      deleted: BlockInfo[];
      /** Blocks the operation moved, in the order to move them back. */
      moved: Place[];
      /** The text the operation replaced. */
      text?: { uid: string; string: string };
    };

type Structure = Extract<Entry, { kind: "structure" }>;

const places = (parentUid: string, uids: string[]): Place[] => uids.map((uid, order) => ({ uid, parentUid, order }));

export interface MergeResult {
  merged: number;
  keptAsChildren: number;
}

export class OutlineOps {
  readonly undoStack: Entry[] = [];

  constructor(private readonly graph: Graph) {}

  private push(entry: Entry): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > 20) this.undoStack.shift();
  }

  /** Remembers how the result looks, once `settled` says the graph shows it (writes can become visible a moment later). */
  private async pushStructure(label: string, affected: string[], settled: () => boolean, change: Partial<Pick<Structure, "created" | "deleted" | "moved" | "text">>): Promise<void> {
    await waitForGraph(settled);
    this.push({ label, kind: "structure", affected, after: this.fingerprint(affected), created: [], deleted: [], moved: [], ...change });
  }

  private holds(parentUid: string, uids: string[]): boolean {
    const children = this.graph.block(parentUid)?.childUids ?? [];
    return uids.every((uid) => children.includes(uid));
  }

  /** Content and place of the blocks. Folding, and blocks added around them, don't count as changes. */
  private fingerprint(uids: string[]): string {
    const content = (n: TreeNode): unknown => [n.uid, n.string, n.heading, n.viewType, n.textAlign, n.children.map(content)];
    return JSON.stringify(
      uids.map((uid) => {
        const tree = this.graph.tree(uid);
        return tree && [this.graph.block(uid)?.parentUid, content(tree)];
      }),
    );
  }

  /** Blocks outside `exclude` that reference `uid` or anything in its subtree. */
  externalRefs(uid: string, exclude: Set<string> = new Set()): number {
    const tree = this.graph.tree(uid);
    if (!tree) return 0;
    const inside = new Set(exclude);
    const walk = (n: TreeNode) => {
      inside.add(n.uid);
      n.children.forEach(walk);
    };
    walk(tree);
    let count = 0;
    for (const id of inside) if (id === uid || this.isDescendant(id, tree)) count += this.graph.referencingBlocks(id).filter((r) => !inside.has(r)).length;
    return count;
  }

  private isDescendant(uid: string, tree: TreeNode): boolean {
    return tree.children.some((c) => c.uid === uid || this.isDescendant(uid, c));
  }

  /** Sorts children; re-reads and retries once if the children changed meanwhile. Returns false when already sorted. */
  async sort(parentUid: string, kind: SortKind, ignoreMarkup = true): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const children = this.graph.children(parentUid);
      if (children.length < 2) return false;
      const before = children.map((c) => c.uid);
      const after = sortedUids(children, kind, ignoreMarkup);
      if (after.every((uid, i) => uid === before[i])) return false;
      try {
        await this.graph.reorderChildren(parentUid, after);
        this.push({ label: "sort", kind: "reorder", parentUid, uids: before });
        return true;
      } catch (error) {
        if (attempt === 1) throw error;
      }
    }
    return false;
  }

  /** Splits a block: it keeps the first piece (and its uid); the rest become siblings or children. */
  async split(uid: string, mode: SplitMode, as: "siblings" | "children", custom = ""): Promise<number> {
    const block = this.graph.block(uid);
    if (!block?.parentUid) throw new Error("This block no longer exists.");
    const pieces = split(block.string, mode, custom);
    if (pieces.length < 2) return 0;
    const created: string[] = [];
    await this.graph.updateBlock(uid, { string: pieces[0] });
    for (const [i, piece] of pieces.slice(1).entries()) {
      const order: Order = as === "siblings" ? block.order + 1 + i : i;
      created.push(await this.graph.createBlock(as === "siblings" ? block.parentUid : uid, order, { string: piece }));
    }
    await this.pushStructure("split", [uid, ...created], () => this.graph.block(uid)?.string === pieces[0] && created.every((id) => this.graph.block(id)), { created, text: { uid, string: block.string } });
    return pieces.length;
  }

  /**
   * Merges blocks into the first (which keeps its uid). Children of merged blocks move under
   * it. Blocks referenced elsewhere are either refused (`keepReferenced` false → throws with the
   * count) or kept intact as children of the result.
   */
  async merge(uids: string[], joiner: string, keepReferenced: boolean): Promise<MergeResult> {
    const blocks = uids.map((uid) => this.graph.block(uid)).filter((b): b is NonNullable<typeof b> => b !== null);
    if (blocks.length < 2) return { merged: 0, keptAsChildren: 0 };
    const set = new Set(uids);
    const [first, ...rest] = blocks;
    const referenced = rest.filter((b) => this.externalRefs(b.uid, set) > 0);
    if (referenced.length && !keepReferenced) {
      const error = new Error(`referenced:${referenced.reduce((n, b) => n + this.externalRefs(b.uid, set), 0)}`);
      error.name = "ReferencedError";
      throw error;
    }
    const mergeable = rest.filter((b) => !referenced.includes(b));
    const string = [first.string, ...mergeable.map((b) => b.string)].filter((s) => s.trim()).join(joiner);
    await this.graph.updateBlock(first.uid, { string });
    for (const block of mergeable) {
      for (const child of this.graph.children(block.uid)) await this.graph.moveBlock(child.uid, first.uid, "last");
      await this.graph.deleteBlock(block.uid);
    }
    for (const block of referenced) await this.graph.moveBlock(block.uid, first.uid, "last");
    const adopted = [...mergeable.flatMap((b) => b.childUids), ...referenced.map((b) => b.uid)];
    const settled = () => this.graph.block(first.uid)?.string === string && this.holds(first.uid, adopted) && !mergeable.some((b) => this.graph.block(b.uid));
    await this.pushStructure("merge", [first.uid], settled, {
      deleted: mergeable,
      moved: [...mergeable.flatMap((b) => places(b.uid, b.childUids)), ...referenced.map((b) => ({ uid: b.uid, parentUid: b.parentUid!, order: b.order }))],
      text: { uid: first.uid, string: first.string },
    });
    return { merged: mergeable.length, keptAsChildren: referenced.length };
  }

  /** Removes exact duplicate children (whitespace/case-insensitive); referenced duplicates stay. */
  async dedupe(parentUid: string): Promise<{ removed: number; keptReferenced: number }> {
    const children = this.graph.children(parentUid);
    const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
    const keeper = new Map<string, string>();
    const duplicates: { uid: string; keep: string }[] = [];
    for (const child of children) {
      const key = norm(child.string);
      if (!key) continue;
      const keep = keeper.get(key);
      if (keep) duplicates.push({ uid: child.uid, keep });
      else keeper.set(key, child.uid);
    }
    const removable = duplicates.filter((d) => this.externalRefs(d.uid) === 0);
    if (!removable.length) return { removed: 0, keptReferenced: duplicates.length };
    const deleted = removable.map((d) => children.find((c) => c.uid === d.uid)!);
    for (const { uid, keep } of removable) {
      for (const child of this.graph.children(uid)) await this.graph.moveBlock(child.uid, keep, "last");
      await this.graph.deleteBlock(uid);
    }
    const settled = () => removable.every((d, i) => !this.graph.block(d.uid) && this.holds(d.keep, deleted[i].childUids));
    await this.pushStructure("dedupe", [...new Set(removable.map((d) => d.keep))], settled, { deleted, moved: deleted.flatMap((b) => places(b.uid, b.childUids)) });
    return { removed: removable.length, keptReferenced: duplicates.length - removable.length };
  }

  /** Makes every descendant a direct child, in depth-first order. */
  async flatten(uid: string): Promise<number> {
    const tree = this.graph.tree(uid);
    if (!tree) throw new Error("This block no longer exists.");
    const order: string[] = [];
    const moved: Place[] = [];
    const walk = (n: TreeNode) => n.children.forEach((c, i) => (order.push(c.uid), moved.push({ uid: c.uid, parentUid: n.uid, order: i }), walk(c)));
    walk(tree);
    if (order.length === tree.children.length) return 0;
    for (const [i, id] of order.entries()) await this.graph.moveBlock(id, uid, i);
    const settled = () => this.graph.block(uid)?.childUids.join() === order.join();
    await this.pushStructure("flatten", [uid], settled, { moved });
    return order.length;
  }

  async toggleNumbered(uid: string): Promise<boolean> {
    const block = this.graph.block(uid);
    if (!block) return false;
    const numbered = block.viewType !== "numbered";
    await this.graph.updateBlock(uid, { viewType: numbered ? "numbered" : "bullet" });
    return numbered;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  async undo(): Promise<string | null> {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    if (entry.kind === "reorder") {
      const current = this.graph.children(entry.parentUid).map((c) => c.uid);
      const original = entry.uids.filter((uid) => current.includes(uid));
      await this.graph.reorderChildren(entry.parentUid, [...original, ...current.filter((uid) => !original.includes(uid))]);
      return entry.label;
    }
    if (!this.canRevert(entry)) {
      this.undoStack.length = 0; // older entries may build on the same blocks
      throw new ChangedError();
    }
    await this.revert(entry);
    return entry.label;
  }

  private canRevert(entry: Structure): boolean {
    if (this.fingerprint(entry.affected) !== entry.after) return false;
    const deleted = new Set(entry.deleted.map((b) => b.uid));
    const parents = [...entry.deleted, ...entry.moved].map((b) => b.parentUid!).filter((uid) => !deleted.has(uid));
    if (!parents.every((uid) => this.graph.tree(uid, 0))) return false;
    return entry.created.every((uid) => this.graph.referencingBlocks(uid).length === 0);
  }

  /** Puts blocks and text back before removing anything, so a failed write can't lose content. */
  private async revert(entry: Structure): Promise<void> {
    const { deleted, moved, created, text } = entry;
    const recreate = new Map(deleted.map((b) => [b.uid, b]));
    // Blocks that go back under a surviving parent, first to last, so each lands on its old position.
    const back = [...deleted.map((b) => ({ uid: b.uid, parentUid: b.parentUid!, order: b.order })), ...moved.filter((m) => !recreate.has(m.parentUid))];
    if (deleted.length) back.sort((a, b) => a.order - b.order);
    const count = new Map(back.map((b) => [b.parentUid, this.graph.tree(b.parentUid, 1)?.children.length ?? 0]));
    for (const place of back) {
      const block = recreate.get(place.uid);
      const siblings = count.get(place.parentUid)!;
      count.set(place.parentUid, siblings + 1);
      const order = Math.min(place.order, siblings); // blocks around it may be gone by now
      if (block) await this.graph.createBlock(place.parentUid, order, { uid: block.uid, string: block.string, open: block.open, ...formatting(block) });
      else await this.graph.moveBlock(place.uid, place.parentUid, order);
    }
    for (const { uid, parentUid, order } of moved) if (recreate.has(parentUid)) await this.graph.moveBlock(uid, parentUid, order);
    if (text) await this.graph.updateBlock(text.uid, { string: text.string });
    for (const uid of created) await this.graph.deleteBlock(uid);
  }
}

const formatting = (b: BlockInfo) => ({ ...(b.heading ? { heading: b.heading } : {}), ...(b.viewType ? { viewType: b.viewType } : {}), ...(b.textAlign ? { textAlign: b.textAlign } : {}) });

/** Undo was refused: the blocks changed since the operation. */
export class ChangedError extends Error {
  override name = "ChangedError";
  constructor() {
    super("These blocks changed since the operation, so it can't be undone safely.");
  }
}

/** The uids by position on the page, top to bottom; blocks of different pages stay grouped by page. */
export function pageOrder(uids: string[], graph: Pick<Graph, "block" | "ancestors">): string[] {
  const pages: (string | null)[] = [];
  const keyed = uids.map((uid) => {
    const page = graph.block(uid)?.pageUid ?? null;
    if (!pages.includes(page)) pages.push(page);
    return { uid, path: [pages.indexOf(page), ...[...graph.ancestors(uid), uid].map((id) => graph.block(id)?.order ?? 0)] };
  });
  const compare = (a: number[], b: number[]) => {
    const i = a.findIndex((n, k) => n !== b[k]);
    return i < 0 ? a.length - b.length : i >= b.length ? 1 : a[i] - b[i];
  };
  return keyed.sort((a, b) => compare(a.path, b.path)).map((k) => k.uid);
}

/** Only the top-level blocks of a selection (a block whose ancestor is selected is dropped). */
export function topLevel(uids: string[], ancestors: (uid: string) => string[]): string[] {
  const set = new Set(uids);
  return uids.filter((uid) => !ancestors(uid).some((a) => set.has(a)));
}
