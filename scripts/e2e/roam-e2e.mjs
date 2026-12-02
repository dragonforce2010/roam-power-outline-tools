// Real-Roam E2E for Outline Tools (run: scripts/e2e/run.sh outline-tools). TEST graph only.
const SLUG = "outline-tools";
const PREFIX = "olt";
const API = "roamOutlineTools";

export async function run({ page, c, H, mediaDir }) {
  await H.openGraph(page);
  await H.lifecycleChecks(page, c, { slug: SLUG, prefix: PREFIX, apiName: API, expectedRoots: 1 });

  const demo = await H.demoPage(page, {
    title: "Outline Tools Demo",
    plugin: "Outline Tools",
    demo: "sort, split, merge, dedupe, flatten",
    blocks: [
      "Reading list",
      ["Zen and the Art of Motorcycle Maintenance", "{{[[DONE]]}} **Atomic Habits**", "deep work", "Book 10", "Book 2", "阿Q正传"],
      "Paste: Ship the beta. Collect feedback! Fix top 3 bugs? 发布正式版。",
      "Groceries",
      ["milk", "Milk ", ["oat milk"], "eggs"],
      "Project tree",
      ["Phase 1", ["Design", ["Wireframes"]], "Phase 2"],
    ],
  });
  const u = demo.uids;
  const children = (uid) => page.evaluate((uid) => (window.roamAlphaAPI.pull("[{:block/children [:block/string :block/order :block/uid]}]", [":block/uid", uid])?.[":block/children"] ?? []).sort((a, b) => a[":block/order"] - b[":block/order"]).map((b) => b[":block/string"]), uid);
  await page.evaluate((uid) => window.roamAlphaAPI.ui.mainWindow.openPage({ page: { uid } }), demo.uid);
  await page.waitForTimeout(1200);

  await page.evaluate(([api, uid]) => window[api].sort(uid, "az"), [API, u["Reading list"]]);
  await page.waitForTimeout(1200);
  const sorted = await children(u["Reading list"]);
  c.check("A→Z sort in one reorderBlocks call: pinyin group, natural numbers, markup ignored (AC-1, AC-2)", JSON.stringify(sorted) === JSON.stringify(["阿Q正传", "{{[[DONE]]}} **Atomic Habits**", "Book 2", "Book 10", "deep work", "Zen and the Art of Motorcycle Maintenance"]), sorted);
  if (mediaDir) await page.screenshot({ path: `${mediaDir}/e2e-sorted.png` });
  await page.evaluate((api) => window[api].undo(), API);
  await page.waitForTimeout(1200);
  c.check("undo puts the original order back", (await children(u["Reading list"]))[0] === "Zen and the Art of Motorcycle Maintenance");

  const paste = u["Paste: Ship the beta. Collect feedback! Fix top 3 bugs? 发布正式版。"];
  await page.evaluate(([api, uid]) => window[api].ops.split(uid, "sentences", "siblings"), [API, paste]);
  await page.waitForTimeout(1500);
  const top = await children(demo.uid);
  c.check("split by sentence keeps the first sentence in the original block (AC-3)", top.includes("Paste: Ship the beta.") && top.includes("Collect feedback!") && top.includes("Fix top 3 bugs?") && top.includes("发布正式版。"), top);
  c.check("…and the original uid holds the first sentence", (await page.evaluate((uid) => window.roamAlphaAPI.pull("[:block/string]", [":block/uid", uid])[":block/string"], paste)) === "Paste: Ship the beta.");

  const dd = await page.evaluate(([api, uid]) => window[api].ops.dedupe(uid), [API, u["Groceries"]]);
  await page.waitForTimeout(1200);
  const groceries = await children(u["Groceries"]);
  c.check("dedupe removes the case/space duplicate and keeps its child", dd.removed === 1 && JSON.stringify(groceries) === JSON.stringify(["milk", "eggs"]) && JSON.stringify(await children(u["milk"])) === JSON.stringify(["oat milk"]), { dd, groceries });

  await page.evaluate(([api, uid]) => window[api].ops.flatten(uid), [API, u["Project tree"]]);
  await page.waitForTimeout(1500);
  const flat = await children(u["Project tree"]);
  c.check("flatten lifts every descendant depth-first", JSON.stringify(flat) === JSON.stringify(["Phase 1", "Design", "Wireframes", "Phase 2"]), flat);
  await page.evaluate((api) => window[api].undo(), API);
  await page.waitForTimeout(1500);
  c.check("undo nests them again with the same uids", JSON.stringify(await children(u["Project tree"])) === JSON.stringify(["Phase 1", "Phase 2"]) && JSON.stringify(await children(u["Design"])) === JSON.stringify(["Wireframes"]));

  // merge with a referenced block: refused, then kept as a child (AC-7)
  const merge = await page.evaluate(async ([api, a, b, ref]) => {
    await window.roamAlphaAPI.data.block.update({ block: { uid: ref, string: `Quote: ((${b}))` } });
    let first = "";
    try {
      await window[api].ops.merge([a, b], " ", false);
    } catch (e) {
      first = String(e.message);
    }
    const second = await window[api].ops.merge([a, b], " ", true);
    return { first, second };
  }, [API, u["Phase 1"], u["Phase 2"], u["eggs"]]);
  await page.waitForTimeout(1200);
  c.check("merging a referenced block is refused, then kept as a child so the ref survives (AC-7)", merge.first === "referenced:1" && merge.second.keptAsChildren === 1 && (await children(u["Phase 1"])).includes("Phase 2"), merge);
  await page.evaluate(([api, uid]) => window[api].ops.toggleNumbered(uid), [API, u["Reading list"]]);
  await page.waitForTimeout(1200);
  const numbered = await page.evaluate((uid) => window.roamAlphaAPI.pull("[:children/view-type]", [":block/uid", uid])[":children/view-type"], u["Reading list"]);
  c.check("toggle numbered uses Roam's numbered view, not text prefixes (FR-6a)", String(numbered).includes("numbered"), numbered);
  if (mediaDir) await page.screenshot({ path: `${mediaDir}/e2e-after.png` });

  await H.teardownChecks(page, c, { slug: SLUG, prefix: PREFIX, apiName: API, expectedRoots: 1 });
}
