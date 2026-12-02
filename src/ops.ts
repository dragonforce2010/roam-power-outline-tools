/**
 * Outline operations with undo. Sorting is one atomic reorderBlocks (undo = reorder back);
 * structural operations snapshot the affected subtrees and restore them with their
 * original uids (so block references keep working after undo).
 */
import type { Graph, Order, TreeNode } from "./core/graph";
import { sortedUids, type SortKind } from "./sort";
import { split, type SplitMode } from "./split";

interface Root {
  tree: TreeNode;
  parentUid: string;
  order: number;
}

type Entry = { label: string; kind: "reorder"; parentUid: string; uids: string[] } | { label: string; kind: "snapshot"; roots: Root[]; created: string[] };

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

  private snapshot(uids: string[]): Root[] {
    return uids
      .map((uid) => {
        const block = this.graph.block(uid);
        const tree = this.graph.tree(uid);
        return block?.parentUid && tree ? { tree, parentUid: block.parentUid, order: block.order } : null;
      })
      .filter((r): r is Root => r !== null);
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
    const roots = this.snapshot([uid]);
    const created: string[] = [];
    await this.graph.updateBlock(uid, { string: pieces[0] });
    for (const [i, piece] of pieces.slice(1).entries()) {
      const order: Order = as === "siblings" ? block.order + 1 + i : i;
      created.push(await this.graph.createBlock(as === "siblings" ? block.parentUid : uid, order, { string: piece }));
    }
    this.push({ label: "split", kind: "snapshot", roots, created: as === "siblings" ? created : [] });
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
    const roots = this.snapshot(uids);
    const mergeable = rest.filter((b) => !referenced.includes(b));
    await this.graph.updateBlock(first.uid, { string: [first.string, ...mergeable.map((b) => b.string)].filter((s) => s.trim()).join(joiner) });
    for (const block of mergeable) {
      for (const child of this.graph.children(block.uid)) await this.graph.moveBlock(child.uid, first.uid, "last");
      await this.graph.deleteBlock(block.uid);
    }
    for (const block of referenced) await this.graph.moveBlock(block.uid, first.uid, "last");
    this.push({ label: "merge", kind: "snapshot", roots, created: [] });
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
    const roots = this.snapshot([...new Set([...removable.map((d) => d.uid), ...removable.map((d) => d.keep)])]);
    for (const { uid, keep } of removable) {
      for (const child of this.graph.children(uid)) await this.graph.moveBlock(child.uid, keep, "last");
      await this.graph.deleteBlock(uid);
    }
    this.push({ label: "dedupe", kind: "snapshot", roots, created: [] });
    return { removed: removable.length, keptReferenced: duplicates.length - removable.length };
  }

  /** Makes every descendant a direct child, in depth-first order. */
  async flatten(uid: string): Promise<number> {
    const tree = this.graph.tree(uid);
    if (!tree) throw new Error("This block no longer exists.");
    const order: string[] = [];
    const walk = (n: TreeNode) => n.children.forEach((c) => (order.push(c.uid), walk(c)));
    walk(tree);
    if (order.length === tree.children.length) return 0;
    const roots = this.snapshot(tree.children.map((c) => c.uid));
    for (const [i, id] of order.entries()) await this.graph.moveBlock(id, uid, i);
    this.push({ label: "flatten", kind: "snapshot", roots, created: [] });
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
    for (const uid of entry.created) if (this.graph.block(uid)) await this.graph.deleteBlock(uid);
    for (const root of entry.roots) if (this.graph.block(root.tree.uid)) await this.graph.deleteBlock(root.tree.uid);
    const sorted = [...entry.roots].sort((a, b) => a.order - b.order);
    for (const root of sorted) await this.restore(root.tree, root.parentUid, root.order);
    return entry.label;
  }

  private async restore(node: TreeNode, parentUid: string, order: Order): Promise<void> {
    if (this.graph.block(node.uid)) await this.graph.deleteBlock(node.uid);
    await this.graph.createBlock(parentUid, order, { uid: node.uid, string: node.string, open: node.open, ...(node.heading ? { heading: node.heading } : {}), ...(node.viewType ? { viewType: node.viewType } : {}) });
    for (const [i, child] of node.children.entries()) await this.restore(child, node.uid, i);
  }
}

/** Only the top-level blocks of a selection (a block whose ancestor is selected is dropped). */
export function topLevel(uids: string[], ancestors: (uid: string) => string[]): string[] {
  const set = new Set(uids);
  return uids.filter((uid) => !ancestors(uid).some((a) => set.has(a)));
}
