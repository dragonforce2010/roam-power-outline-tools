import { act } from "react-dom/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import extension from "../src/index";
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
});
