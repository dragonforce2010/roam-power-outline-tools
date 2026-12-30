import { act } from "react-dom/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import extension from "../src/index";
import { ChangedError } from "../src/ops";
import { fakeRoam, flush, resetDom, roamShell } from "./shared/fake-roam";

beforeEach(() => {
  resetDom();
  roamShell();
});
afterEach(() => extension.onunload());

describe("lifecycle and menus", () => {
  it("registers menus once, hides entries that don't fit, and cleans up", async () => {
    const roam = fakeRoam();
    (window.roamAlphaAPI as unknown as { pull: (p: string, e: [string, string]) => unknown }).pull = (_p, e) => (e[1] === "parent" ? { ":block/children": [{}, {}, {}] } : e[1] === "single" ? { ":block/children": [{}] } : null);
    await act(async () => {
      extension.onload(roam.args);
      extension.onload(roam.args);
      await flush();
    });
    expect(roam.menus.blockContextMenu.size).toBe(6);
    expect(roam.menus.msContextMenu.size).toBe(2);
    expect(roam.slash.has("Sort children")).toBe(true);
    const when = (label: string, uid: string, extra: Record<string, unknown> = {}) =>
      (roam.menus.blockContextMenu.get(`Outline Tools: ${label}`) as unknown as { "display-conditional": (c: unknown) => boolean })["display-conditional"]({ "block-uid": uid, "block-string": "text", "read-only?": false, ...extra });
    expect(when("Sort children A → Z", "parent")).toBe(true);
    expect(when("Sort children A → Z", "single")).toBe(false);
    expect(when("Flatten children", "single")).toBe(true);
    expect(when("Sort children A → Z", "parent", { "read-only?": true })).toBe(false);
    expect(roam.stored.size).toBe(0);
    extension.onunload();
    expect(document.querySelectorAll("[data-olt-root], style[data-olt-style]")).toHaveLength(0);
    expect(roam.menus.blockContextMenu.size + roam.menus.msContextMenu.size + roam.commands.size + roam.slash.size).toBe(0);
  });

  it("the sort chooser picks with a number key", async () => {
    const roam = fakeRoam();
    await act(async () => {
      extension.onload(roam.args);
      await flush();
    });
    const sorted: string[] = [];
    const api = (window as unknown as { roamOutlineTools: { ops: { sort: (uid: string, kind: string) => Promise<boolean> } } }).roamOutlineTools;
    api.ops.sort = async (uid, kind) => {
      sorted.push(`${uid}:${kind}`);
      return true;
    };
    await act(async () => {
      roam.commands.get("Outline Tools: Sort children of focused block…")!();
      await flush();
    });
    expect(document.querySelector(".olt-dialog")).toBeNull(); // no focused block → warning, no dialog
    roam.focused = { "block-uid": "abc", "window-id": "w" };
    await act(async () => {
      roam.commands.get("Outline Tools: Sort children of focused block…")!();
      await flush();
    });
    const body = document.querySelector(".olt-dialog .bp3-dialog-body, .olt-dialog [tabindex='-1']")!;
    await act(async () => {
      body.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true }));
      await flush();
    });
    expect(sorted).toEqual(["abc:za"]);
  });

  // Depot PR #1585: block-menu entries checked read-only, the multi-select merge did not.
  it("offers Merge only when the selection can be edited", async () => {
    const roam = fakeRoam();
    await act(async () => {
      extension.onload(roam.args);
      await flush();
    });
    const merge = roam.menus.msContextMenu.get("Outline Tools: Merge selected blocks") as unknown as { "display-conditional": (c: unknown) => boolean };
    const when = (context: Record<string, unknown>) => merge["display-conditional"]({ blocks: [], ...context });
    expect(when({ "read-only": false, immutable: false })).toBe(true); // the context Roam sends
    expect(when({ "read-only": true, immutable: false })).toBe(false);
    expect(when({ "read-only": false, immutable: true })).toBe(false);
  });

  // Depot PR #1585: canSet only says who may change the settings, so it blocked Merge for people who can edit.
  it("Merge runs when only the settings are locked by an admin", async () => {
    const roam = fakeRoam();
    roam.api.settings.canSet = false;
    await act(async () => {
      extension.onload(roam.args);
      await flush();
    });
    const api = (window as unknown as { roamOutlineTools: { ops: { merge: (uids: string[]) => Promise<unknown> } } }).roamOutlineTools;
    let merged = 0;
    api.ops.merge = async () => (merged++, { merged: 1, keptAsChildren: 0 });
    roam.selected.push("a", "b");
    await act(async () => {
      roam.commands.get("Outline Tools: Merge selected blocks")!();
      await flush();
    });
    expect(merged).toBe(1);
  });

  // Depot PR #1585, seen in Roam: clicking a menu entry clears the selection first, so
  // getSelected() is empty by then; the selected blocks only arrive in the callback's context.
  it("Merge uses the blocks Roam passes to the menu entry", async () => {
    const roam = fakeRoam();
    await act(async () => {
      extension.onload(roam.args);
      await flush();
    });
    const api = (window as unknown as { roamOutlineTools: { ops: { merge: (uids: string[]) => Promise<unknown> } } }).roamOutlineTools;
    const merged: string[][] = [];
    api.ops.merge = async (uids) => {
      merged.push(uids);
      return { merged: 1, keptAsChildren: 0 };
    };
    const entry = roam.menus.msContextMenu.get("Outline Tools: Merge selected blocks") as unknown as { callback: (c: unknown) => unknown };
    expect(roam.selected).toEqual([]);
    await act(async () => {
      await entry.callback({ blocks: [{ "block-uid": "a" }, { "block-uid": "b" }], "read-only": false, immutable: false });
      await flush();
    });
    expect(merged).toEqual([["a", "b"]]);
  });

  // Depot PR #1585: a refused undo has to tell the user why.
  it("explains when undo is refused", async () => {
    const roam = fakeRoam();
    await act(async () => {
      extension.onload(roam.args);
      await flush();
    });
    const api = (window as unknown as { roamOutlineTools: { ops: { undo: () => Promise<string | null> } } }).roamOutlineTools;
    api.ops.undo = async () => {
      throw new ChangedError();
    };
    await act(async () => {
      roam.commands.get("Outline Tools: Undo last operation")!();
      await flush();
    });
    expect(document.body.textContent).toContain("These blocks changed since the operation");
  });

  // Depot PR #1585, follow-up: a double-pressed hotkey ran two operations at once.
  it("runs one operation at a time", async () => {
    const roam = fakeRoam({ "olt-language": "en" });
    await act(async () => {
      extension.onload(roam.args);
      await flush();
    });
    const api = (window as unknown as { roamOutlineTools: { ops: { merge: (uids: string[]) => Promise<unknown> } } }).roamOutlineTools;
    let started = 0;
    let finish = () => undefined as void;
    api.ops.merge = () => (started++, new Promise((resolve) => (finish = () => resolve({ merged: 1, keptAsChildren: 0 }))));
    roam.selected.push("a", "b");
    const press = () =>
      act(async () => {
        roam.commands.get("Outline Tools: Merge selected blocks")!();
        await flush();
      });
    await press();
    await press();
    expect(started).toBe(1);
    expect(document.querySelector(".olt-toast")?.textContent).toContain("Still working");
    await act(async () => {
      finish();
      await flush();
    });
    await press();
    expect(started).toBe(2);
    finish();
  });
});
