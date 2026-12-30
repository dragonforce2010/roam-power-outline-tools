/**
 * Outline Tools — Roam Depot entry point.
 */
import React from "react";
import { registerBlockMenu, registerMultiSelectMenu, registerPalette, registerSlash } from "./core/commands";
import { copyText, mountReact } from "./core/dom";
import { roamGraph } from "./core/graph";
import { fill, resolveLanguage } from "./core/i18n";
import { startInstance, stopInstance } from "./core/lifecycle";
import { SettingsStore } from "./core/settings-store";
import { StyleSlots } from "./core/style-slots";
import { Toaster, toastCss } from "./core/toast";
import { ChangedError, OutlineOps, pageOrder, PartialError, topLevel } from "./ops";
import { SCHEMA } from "./settings";
import { SORT_KINDS, type SortKind } from "./sort";
import type { SplitMode } from "./split";
import { STRINGS } from "./strings";
import type { OnloadArgs } from "./types";
import { Chooser, ChooserController } from "./ui/Chooser";
import { settingsCss } from "./ui/settings-panel";
import { SettingsTab } from "./ui/SettingsTab";
import css from "./ui/styles.css";

declare const __E2E__: boolean;

export const VERSION = "1.0.3";
const INSTANCE = "__roamOutlineTools";
const API_NAME = "roamOutlineTools";

function onload({ extensionAPI }: OnloadArgs) {
  const lifecycle = startInstance(INSTANCE, "Outline Tools");
  const slots = new StyleSlots("olt");
  lifecycle.track("style slots", () => slots.removeAll());
  slots.set("ui", css + toastCss("olt") + settingsCss("olt"));

  const store = new SettingsStore(extensionAPI, SCHEMA, "Outline Tools");
  const t = () => STRINGS[resolveLanguage(store.get("language"))];
  const graph = roamGraph();
  const ops = new OutlineOps(graph);
  const toaster = new Toaster("olt", lifecycle);
  const chooser = new ChooserController();
  mountReact(lifecycle, "chooser", document.body.appendChild(document.createElement("div")), React.createElement(Chooser, { controller: chooser, cancel: () => t().cancel }), "data-olt-root");

  const done = (message: string, undoable = true) => toaster.show({ message, intent: "success", actions: undoable ? [{ label: t().undo, run: undo }] : [] });
  let busy = false;
  /** One operation at a time: a hotkey pressed twice must not run on blocks that are still changing. */
  const guard = async (work: () => Promise<void>) => {
    if (busy) return void toaster.show({ message: t().busy, timeoutMs: 2000 });
    busy = true;
    try {
      const active = document.activeElement;
      if (active instanceof HTMLTextAreaElement && active.classList.contains("rm-block-input")) {
        active.blur();
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      await work();
    } catch (error) {
      const partial = error instanceof PartialError;
      const message = fill(t().failed, { error: error instanceof Error ? error.message : String(error) });
      toaster.show({ message: partial ? `${message}. ${t().failedPartly}` : message, intent: "danger", timeoutMs: partial ? 12_000 : undefined, actions: partial ? [{ label: t().undo, run: undo }] : [] });
    } finally {
      busy = false;
    }
  };
  const undo = () =>
    guard(async () => {
      try {
        const label = await ops.undo();
        toaster.show({ message: label ? fill(t().undone, { what: label }) : t().nothingToUndo, timeoutMs: 2500 });
      } catch (error) {
        if (!(error instanceof ChangedError)) throw error;
        toaster.show({ message: t().changedSince, intent: "warning" });
      }
    });

  const sort = (uid: string, kind: SortKind) =>
    guard(async () => {
      const n = graph.children(uid).length;
      const changed = await ops.sort(uid, kind, store.get("ignoreMarkup"));
      if (changed) done(fill(t().sorted, { n }));
      else toaster.show({ message: t().alreadySorted, timeoutMs: 2000 });
    });
  const chooseSort = async (uid: string) => {
    const s = t();
    const pick = await chooser.choose(s.sortTitle, SORT_KINDS.map((id) => ({ id, label: s[id] })));
    if (pick) await sort(uid, pick.id as SortKind);
  };
  const chooseSplit = async (uid: string) => {
    const s = t();
    const modes: SplitMode[] = ["lines", "sentences", "comma", "semicolon", "custom"];
    const pick = await chooser.choose(s.splitTitle, modes.map((id) => ({ id, label: s[id] })));
    if (!pick) return;
    let custom = "";
    if (pick.id === "custom") {
      const answer = await chooser.choose(s.splitTitle, [{ id: "custom", label: s.splitTitle }], { input: s.customPrompt });
      if (!answer?.text) return;
      custom = answer.text;
    }
    await guard(async () => {
      const n = await ops.split(uid, pick.id as SplitMode, store.get("splitTarget"), custom);
      if (n) done(fill(s.splitDone, { n }));
      else toaster.show({ message: s.nothingToSplit, timeoutMs: 2000 });
    });
  };
  // Roam clears the selection when a menu entry is clicked and passes the blocks in the context instead (seen in Roam).
  const selection = (context?: Record<string, unknown>) => {
    const ui = window.roamAlphaAPI?.ui;
    const passed = Array.isArray(context?.blocks) ? (context.blocks as { "block-uid": string }[]) : [];
    const uids = [...new Set([...passed.map((x) => x["block-uid"]), ...(ui?.multiselect?.getSelected().map((x) => x["block-uid"]) ?? []), ...(ui?.individualMultiselect?.getSelectedUids() ?? [])])];
    return pageOrder(topLevel(uids, (uid) => graph.ancestors(uid)), graph);
  };
  const merge = async (context?: Record<string, unknown>) => {
    const s = t();
    const uids = selection(context);
    if (uids.length < 2) return toaster.show({ message: s.selectFirst, intent: "warning" });
    const joiner = store.get("joiner") === "newline" ? "\n" : " ";
    await guard(async () => {
      let result;
      try {
        result = await ops.merge(uids, joiner, false);
      } catch (error) {
        if (!(error instanceof Error) || error.name !== "ReferencedError") throw error;
        const n = error.message.split(":")[1];
        const pick = await chooser.choose(s.mergeTitle, [{ id: "keep", label: s.keepAsChildren }], { body: fill(s.mergeBody, { n }) });
        if (!pick) return;
        result = await ops.merge(uids, joiner, true);
      }
      done(fill(s.merged, { n: result.merged + 1 }) + (result.keptAsChildren ? fill(s.keptChildren, { n: result.keptAsChildren }) : ""));
    });
  };
  const copyRefs = async (context?: Record<string, unknown>) => {
    const uids = selection(context);
    if (!uids.length) return toaster.show({ message: t().selectFirst, intent: "warning" });
    if (await copyText(uids.map((uid) => `((${uid}))`).join("\n"))) toaster.show({ message: fill(t().copied, { n: uids.length }), intent: "success" });
  };
  const dedupe = (uid: string) =>
    guard(async () => {
      const { removed, keptReferenced } = await ops.dedupe(uid);
      if (removed) done(fill(t().deduped, { n: removed }) + (keptReferenced ? fill(t().dedupedKept, { n: keptReferenced }) : ""));
      else toaster.show({ message: t().noDuplicates, timeoutMs: 2000 });
    });
  const flatten = (uid: string) =>
    guard(async () => {
      const n = await ops.flatten(uid);
      if (n) done(fill(t().flattened, { n }));
      else toaster.show({ message: t().nothingToFlatten, timeoutMs: 2000 });
    });
  const numbered = (uid: string) =>
    guard(async () => {
      const on = await ops.toggleNumbered(uid);
      done(on ? t().numberedOn : t().numberedOff);
    });

  const kids = (uid: string) => window.roamAlphaAPI?.pull("[{:block/children [:block/uid]}]", [":block/uid", uid])?.[":block/children"];
  const hasKids = (context: RoamBlockContext, min = 2) => !context["read-only?"] && ((kids(context["block-uid"]) as unknown[] | undefined)?.length ?? 0) >= min;
  registerBlockMenu(lifecycle, [
    { label: "Outline Tools: Sort children A → Z", run: (c) => sort(c["block-uid"], "az"), when: (c) => hasKids(c) },
    { label: "Outline Tools: Sort children…", run: (c) => chooseSort(c["block-uid"]), when: (c) => hasKids(c) },
    { label: "Outline Tools: Split block…", run: (c) => chooseSplit(c["block-uid"]), when: (c) => !c["read-only?"] && !!c["block-string"].trim() },
    { label: "Outline Tools: Remove duplicate children", run: (c) => dedupe(c["block-uid"]), when: (c) => hasKids(c) },
    { label: "Outline Tools: Flatten children", run: (c) => flatten(c["block-uid"]), when: (c) => hasKids(c, 1) },
    { label: "Outline Tools: Toggle numbered children", run: (c) => numbered(c["block-uid"]), when: (c) => hasKids(c, 1) },
  ]);
  registerMultiSelectMenu(lifecycle, [
    { label: "Outline Tools: Merge selected blocks", run: merge, when: (c) => !c["read-only"] && !c["read-only?"] && !c["immutable"] },
    { label: "Outline Tools: Copy block refs (parents only)", run: copyRefs },
  ]);
  const focused = () => {
    const uid = window.roamAlphaAPI?.ui.getFocusedBlock()?.["block-uid"];
    if (!uid) toaster.show({ message: t().focusFirst, intent: "warning" });
    return uid ?? null;
  };
  registerPalette(extensionAPI, lifecycle, [
    { label: "Outline Tools: Sort children of focused block…", run: async () => void (focused() && (await chooseSort(focused()!))) },
    { label: "Outline Tools: Split focused block…", run: async () => void (focused() && (await chooseSplit(focused()!))) },
    { label: "Outline Tools: Merge selected blocks", run: merge },
    { label: "Outline Tools: Copy block refs of selection (parents only)", run: copyRefs },
    { label: "Outline Tools: Undo last operation", run: undo },
  ]);
  registerSlash(extensionAPI, lifecycle, [
    {
      label: "Sort children",
      run: (context) => {
        void chooseSort(context["block-uid"]);
        return "";
      },
    },
  ]);

  void extensionAPI.settings.panel?.create({
    tabTitle: "Roam Power Outline Tools",
    settings: [{ id: "olt-panel", name: "Roam Power Outline Tools", action: { type: "reactComponent", component: () => React.createElement(SettingsTab, { store, t }) } }],
  });

  const publicApi = {
    version: VERSION,
    // Only the end-to-end build lets the page run operations (webpack --env e2e).
    ...(__E2E__ ? { ops, sort: (uid: string, kind: SortKind) => ops.sort(uid, kind, store.get("ignoreMarkup")), undo: () => ops.undo() } : {}),
  };
  (window as unknown as Record<string, unknown>)[API_NAME] = publicApi;
  lifecycle.track("public api", () => delete (window as unknown as Record<string, unknown>)[API_NAME]);
}

function onunload() {
  stopInstance(INSTANCE);
}

export default { onload, onunload };
