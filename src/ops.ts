/**
 * Outline operations with undo. Sorting is one atomic reorderBlocks (undo = reorder back).
 * Structural operations are undone by the reverse operation: a block the user already had is
 * never deleted, and only blocks the operation itself deleted are created again (with their
 * original uids, so block references keep working). Undo refuses when the blocks changed since.
 * An operation whose write fails partway is taken back the same way.
 */
import { waitForGraph, type BlockInfo, type Graph, type Order, type TreeNode } from "./core/graph";
import { sortedUids, type SortKind } from "./sort";
import { exactRanges, split, type SplitMode } from "./split";

/** Where a block was before it was moved. */
interface Place {
  uid: string;
  parentUid: string;
  order: number;
}

type Entry =
  | { label: string; kind: "reorder"; parentUid: string; uids: string[]; after: string[] }
  | { label: string; kind: "view"; uid: string; before: string; after: string }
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
/** The writes a structural operation has made so far. */
type Done = Pick<Structure, "created" | "deleted" | "moved" | "text">;

/**
 * Text for finding duplicates: spacing and the case of words don't matter. Web addresses, code,
 * math, {{components}}, [[pages]], #tags and ((refs)) are compared exactly, because there case and
 * spacing make a difference.
 */
function sameText(text: string): string {
  const source = text.trim();
  const words = (prose: string) =>
    prose
      .replace(/\s+/g, " ")
      .split(/(https?:\/\/\S+|#[^\s#[\]]+)/)
      .map((part, i) => (i % 2 ? part : part.toLowerCase()))
      .join("");
  let key = "";
  let at = 0;
  for (const [start, end] of exactRanges(source)) {
    key += words(source.slice(at, start)) + source.slice(start, end);
    at = end;
  }
  return key + words(source.slice(at));
}

/** Roam stores no view type for a list that never left the default, and "bullet" after switching back. */
const viewOf = (block: { viewType: string | null }) => block.viewType ?? "bullet";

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

  /**
   * Runs a structural operation. `work` notes every write in `done` as soon as it succeeded, so
   * that a failure partway can be taken back; it returns a check that the graph shows the result
   * (writes can become visible a moment later). `affected` may grow while it runs.
   */
  private async transact(label: string, affected: string[], work: (done: Done) => Promise<() => boolean>): Promise<void> {
    const entry: Structure = { label, kind: "structure", affected, after: "", created: [], deleted: [], moved: [] };
    try {
      await waitForGraph(await work(entry));
    } catch (error) {
      if (!entry.created.length && !entry.deleted.length && !entry.moved.length && !entry.text) throw error;
      try {
        await this.revert(entry);
      } catch {
        await this.keepForUndo(entry);
        throw new PartialError(error);
      }
      throw error;
    }
    entry.after = this.fingerprint(affected);
    this.push(entry);
  }

  /** Puts an entry whose revert failed on the stack, as the graph is now, so Undo can continue. */
  private async keepForUndo(entry: Structure): Promise<void> {
    await waitForGraph(() => null, 300);
    entry.after = this.fingerprint(entry.affected);
    this.push(entry);
  }

  private holds(parentUid: string, uids: string[]): boolean {
    const children = this.graph.block(parentUid)?.childUids ?? [];
    return uids.every((uid) => children.includes(uid));
  }

  /** Content and place of the blocks. Folding, and blocks added around them, don't count as changes. */
  private fingerprint(uids: string[]): string {
    const content = (n: TreeNode): unknown => [n.uid, n.string, n.heading, viewOf(n), n.textAlign, n.children.map(content)];
    return JSON.stringify(
      uids.map((uid) => {
        const tree = this.graph.tree(uid);
        return tree && [this.graph.block(uid)?.parentUid, content(tree)];
      }),
    );
  }

  /**
   * References that would point to nothing if `uid` were deleted, wherever they are: elsewhere, in
   * another selected block, or in the block's own children, whose text all survives. References to
   * its descendants don't count, because those blocks are moved. `ownText`: does its own text survive?
   */
  private survivingRefs(uid: string, ownText: boolean): number {
    return this.graph.referencingBlocks(uid).filter((ref) => ownText || ref !== uid).length;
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
        this.push({ label: "sort", kind: "reorder", parentUid, uids: before, after });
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
    const parentUid = as === "siblings" ? block.parentUid : uid;
    const affected = [uid];
    await this.transact("split", affected, async (done) => {
      // The other pieces first: until they exist, the block keeps its whole text.
      for (const [i, piece] of pieces.slice(1).entries()) {
        const order: Order = as === "siblings" ? block.order + 1 + i : i;
        const id = await this.graph.createBlock(parentUid, order, { string: piece });
        done.created.push(id);
        affected.push(id);
      }
      await this.graph.updateBlock(uid, { string: pieces[0] });
      done.text = { uid, string: block.string };
      return () => this.graph.block(uid)?.string === pieces[0] && done.created.every((id) => this.graph.block(id));
    });
    return pieces.length;
  }

  /**
   * Merges blocks into the first (which keeps its uid). Children of merged blocks move under
   * it. Blocks that something references are either refused (`keepReferenced` false → throws with the
   * count) or kept intact as children of the result.
   */
  async merge(uids: string[], joiner: string, keepReferenced: boolean): Promise<MergeResult> {
    const blocks = uids.map((uid) => this.graph.block(uid)).filter((b): b is NonNullable<typeof b> => b !== null);
    if (blocks.length < 2) return { merged: 0, keptAsChildren: 0 };
    const [first, ...rest] = blocks;
    const referenced = rest.filter((b) => this.survivingRefs(b.uid, true) > 0);
    if (referenced.length && !keepReferenced) {
      const error = new Error(`referenced:${referenced.reduce((n, b) => n + this.survivingRefs(b.uid, true), 0)}`);
      error.name = "ReferencedError";
      throw error;
    }
    const mergeable = rest.filter((b) => !referenced.includes(b));
    const string = [first.string, ...mergeable.map((b) => b.string)].filter((s) => s.trim()).join(joiner);
    await this.transact("merge", [first.uid], async (done) => {
      await this.graph.updateBlock(first.uid, { string });
      done.text = { uid: first.uid, string: first.string };
      for (const block of mergeable) await this.dissolve(block, first.uid, done);
      for (const block of referenced) {
        await this.graph.moveBlock(block.uid, first.uid, "last");
        done.moved.push({ uid: block.uid, parentUid: block.parentUid!, order: block.order });
      }
      const adopted = done.moved.map((m) => m.uid);
      return () => this.graph.block(first.uid)?.string === string && this.holds(first.uid, adopted) && !mergeable.some((b) => this.graph.block(b.uid));
    });
    return { merged: mergeable.length, keptAsChildren: referenced.length };
  }

  /**
   * Moves a block's children to the end of `into` and deletes the block. A child that was added
   * in the meantime would be deleted with it, so then the operation stops and is taken back.
   */
  private async dissolve(block: BlockInfo, into: string, done: Done): Promise<void> {
    const moved: string[] = [];
    for (const [order, child] of this.graph.children(block.uid).entries()) {
      await this.graph.moveBlock(child.uid, into, "last");
      done.moved.push({ uid: child.uid, parentUid: block.uid, order });
      moved.push(child.uid);
    }
    const left = () => this.graph.block(block.uid)?.childUids ?? [];
    await waitForGraph(() => !left().some((uid) => moved.includes(uid))); // the moves can show a moment later
    if (left().length) throw new Error("A block got new children in the meantime. Please try again.");
    await this.graph.deleteBlock(block.uid);
    done.deleted.push(block);
  }

  /** Removes duplicate children (see `sameText`); referenced duplicates stay. */
  async dedupe(parentUid: string): Promise<{ removed: number; keptReferenced: number }> {
    const children = this.graph.children(parentUid);
    const keeper = new Map<string, string>();
    const duplicates: { uid: string; keep: string }[] = [];
    for (const child of children) {
      const key = sameText(child.string);
      if (!key) continue;
      const keep = keeper.get(key);
      if (keep) duplicates.push({ uid: child.uid, keep });
      else keeper.set(key, child.uid);
    }
    const removable = duplicates.filter((d) => this.survivingRefs(d.uid, false) === 0);
    if (!removable.length) return { removed: 0, keptReferenced: duplicates.length };
    const block = new Map(children.map((c) => [c.uid, c]));
    await this.transact("dedupe", [...new Set(removable.map((d) => d.keep))], async (done) => {
      for (const { uid, keep } of removable) await this.dissolve(block.get(uid)!, keep, done);
      return () => removable.every((d) => !this.graph.block(d.uid) && this.holds(d.keep, block.get(d.uid)!.childUids));
    });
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
    await this.transact("flatten", [uid], async (done) => {
      for (const [i, id] of order.entries()) {
        await this.graph.moveBlock(id, uid, i);
        done.moved.push(moved[i]);
      }
      return () => this.graph.block(uid)?.childUids.join() === order.join();
    });
    return order.length;
  }

  async toggleNumbered(uid: string): Promise<boolean> {
    const block = this.graph.block(uid);
    if (!block) return false;
    const numbered = block.viewType !== "numbered";
    const after = numbered ? "numbered" : "bullet";
    await this.graph.updateBlock(uid, { viewType: after });
    this.push({ label: "numbered list", kind: "view", uid, before: viewOf(block), after });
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
      const sorted = current.filter((uid) => entry.after.includes(uid));
      if (sorted.join() !== entry.after.filter((uid) => current.includes(uid)).join()) this.refuse(); // reordered by hand since
      const original = entry.uids.filter((uid) => current.includes(uid));
      // Blocks added since stay where they are.
      await this.graph.reorderChildren(entry.parentUid, current.map((uid) => (entry.after.includes(uid) ? original.shift()! : uid)));
      return entry.label;
    }
    if (entry.kind === "view") {
      const block = this.graph.block(entry.uid);
      if (!block || viewOf(block) !== entry.after) this.refuse();
      await this.graph.updateBlock(entry.uid, { viewType: entry.before });
      return entry.label;
    }
    if (!this.canRevert(entry)) this.refuse();
    try {
      await this.revert(entry);
    } catch (error) {
      await this.keepForUndo(entry);
      throw error;
    }
    return entry.label;
  }

  private refuse(): never {
    this.undoStack.length = 0; // older entries may build on the same blocks
    throw new ChangedError();
  }

  private canRevert(entry: Structure): boolean {
    if (this.fingerprint(entry.affected) !== entry.after) return false;
    const deleted = new Set(entry.deleted.map((b) => b.uid));
    const parents = [...entry.deleted, ...entry.moved].map((b) => b.parentUid!).filter((uid) => !deleted.has(uid));
    if (!parents.every((uid) => this.graph.tree(uid, 0))) return false;
    return entry.created.every((uid) => this.graph.referencingBlocks(uid).length === 0);
  }

  /**
   * Puts blocks and text back before removing anything, so a failed write can't lose content.
   * Safe to run again after it failed: what is back already is left alone.
   */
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
      if (block && this.graph.block(place.uid)) continue;
      if (block) await this.graph.createBlock(place.parentUid, order, { uid: block.uid, string: block.string, open: block.open, ...formatting(block) });
      else await this.graph.moveBlock(place.uid, place.parentUid, order);
    }
    for (const { uid, parentUid, order } of moved) if (recreate.has(parentUid)) await this.graph.moveBlock(uid, parentUid, order);
    if (text) await this.graph.updateBlock(text.uid, { string: text.string });
    for (const uid of created) if (this.graph.block(uid)) await this.graph.deleteBlock(uid);
  }
}

const formatting = (b: BlockInfo) => ({ ...(b.heading ? { heading: b.heading } : {}), ...(b.viewType ? { viewType: b.viewType } : {}), ...(b.textAlign ? { textAlign: b.textAlign } : {}) });

/** An operation failed and could not be taken back completely; what is left is on the undo stack. */
export class PartialError extends Error {
  override name = "PartialError";
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
  }
}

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
