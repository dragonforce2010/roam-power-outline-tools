// Real-Roam E2E for Outline Tools (run: scripts/e2e/run.sh outline-tools). TEST graph only.
const SLUG = "outline-tools";
const PREFIX = "olt";
const API = "roamOutlineTools";
// Same source with the operations exposed on `window` (npm run build:e2e); the shipped build has no such API.
const E2E_SLUG = "outline-tools/e2e-build";

export async function run({ page, c, H, mediaDir }) {
  await H.openGraph(page);
  await H.lifecycleChecks(page, c, { slug: SLUG, prefix: PREFIX, apiName: API, expectedRoots: 1 });
  c.check("the shipped build exposes no operations on window (PR #1585)", (await page.evaluate((api) => Object.keys(window[api]).join(), API)) === "version");
  await H.uninstall(page, SLUG);
  c.check("the e2e build installs", await H.install(page, E2E_SLUG, API));
  try {
    await operations({ page, c, H, mediaDir });
    await safeUndo({ page, c, H, mediaDir });
    await thirdReview({ page, c, H });
    await followUps({ page, c, H, mediaDir });
  } finally {
    await H.uninstall(page, E2E_SLUG);
    await H.install(page, SLUG, API);
  }
  await H.teardownChecks(page, c, { slug: SLUG, prefix: PREFIX, apiName: API, expectedRoots: 1 });
}

async function operations({ page, c, H, mediaDir }) {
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
}

// Depot PR #1585: undo used to delete the blocks, with everything added since, and rebuild them.
async function safeUndo({ page, c, H, mediaDir }) {
  const code = "```javascript\nconst a = 1;\nconst b = 2;\n```";
  const demo = await H.demoPage(page, {
    title: "Outline Tools Undo Demo",
    plugin: "Outline Tools",
    demo: "safe undo, code blocks, merge order",
    blocks: [
      "Launch plan. Draft the post. Book the room.",
      `Steps:\n${code}\nShip it`,
      "Merge",
      ["Alpha", "Beta", ["Beta note"], "Gamma"],
      "Nested",
      ["Phase 1", ["Design", ["Wireframes"]], "Phase 2"],
      "Fruit",
      ["pear", ["ripe"], "Pear", ["green"], "plum"],
      "See also",
    ],
  });
  const u = demo.uids;
  await page.evaluate((uid) => window.roamAlphaAPI.ui.mainWindow.openPage({ page: { uid } }), demo.uid);
  await page.waitForTimeout(1200);
  // Uid, text, formatting and creation time of everything on the page: equal means nothing was rebuilt.
  const dump = () =>
    page.evaluate((uid) => {
      const walk = (b) => [b[":block/uid"], b[":block/string"], b[":block/heading"] ?? 0, b[":create/time"], (b[":block/children"] ?? []).sort((x, y) => x[":block/order"] - y[":block/order"]).map(walk)];
      return JSON.stringify(walk(window.roamAlphaAPI.pull("[:block/uid :block/string :block/heading :block/order :create/time {:block/children ...}]", [":block/uid", uid])));
    }, demo.uid);
  const withoutTimes = (json) => json.replace(/\b\d{13}\b/g, "t");
  const op = (name, ...args) => page.evaluate(([api, name, args]) => window[api].ops[name](...args), [API, name, args]);
  const undo = () =>
    page.evaluate(async (api) => {
      try {
        return (await window[api].undo()) ?? "nothing";
      } catch (e) {
        return `refused: ${e.message}`;
      }
    }, API);
  const strings = (uid) => page.evaluate((uid) => (window.roamAlphaAPI.pull("[{:block/children [:block/string :block/order]}]", [":block/uid", uid])?.[":block/children"] ?? []).sort((a, b) => a[":block/order"] - b[":block/order"]).map((b) => b[":block/string"]), uid);
  const addChild = (parent, string) => page.evaluate(([parent, string]) => window.roamAlphaAPI.data.block.create({ location: { "parent-uid": parent, order: "last" }, block: { string } }), [parent, string]);

  const start = await dump();
  const plan = u["Launch plan. Draft the post. Book the room."];
  await op("split", plan, "sentences", "siblings");
  c.check("undoing a split restores the page without rebuilding anything", (await undo()) === "split" && (await dump()) === start);
  await op("flatten", u["Nested"]);
  c.check("undoing a flatten restores the page without rebuilding anything", (await undo()) === "flatten" && (await dump()) === start);
  await op("dedupe", u["Fruit"]);
  c.check("undoing a dedupe brings the duplicate and its child back in place", (await undo()) === "dedupe" && withoutTimes(await dump()) === withoutTimes(start));

  const steps = u[`Steps:\n${code}\nShip it`];
  await op("split", steps, "lines", "siblings");
  const top = await strings(demo.uid);
  c.check("splitting by line keeps the code block whole", top.includes("Steps:") && top.includes(code) && top.includes("Ship it"), top);
  await undo();

  // Split, add notes, undo: the notes used to be deleted.
  await op("split", plan, "sentences", "siblings");
  await addChild(plan, "An hour of notes");
  const edited = await dump();
  const refused = await undo();
  c.check("undo refuses when a block got new children, and changes nothing", refused.startsWith("refused: These blocks changed") && (await dump()) === edited, refused);

  // Merge through Roam's own multi-select menu, dragging from the last block up to the first.
  const spots = await page.evaluate((texts) => texts.map((text) => {
    const row = [...document.querySelectorAll(".roam-article .rm-block-main")].find((e) => e.querySelector(".rm-block-text")?.textContent.trim() === text);
    const r = row.getBoundingClientRect();
    const b = row.querySelector(".rm-bullet").getBoundingClientRect();
    return { x: r.left + 60, y: r.top + r.height / 2, bx: b.left + b.width / 2, by: b.top + b.height / 2 };
  }), ["Alpha", "Gamma"]);
  const [first, last] = spots;
  await page.mouse.move(last.x, last.y);
  await page.mouse.down();
  await page.mouse.move(last.x, (first.y + last.y) / 2, { steps: 8 });
  await page.mouse.move(first.x, first.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  await page.mouse.click(first.bx, first.by, { button: "right" });
  await H.waitFor(page, () => [...document.querySelectorAll(".bp3-menu li .bp3-menu-item")].some((e) => /^(Plugins|Extensions)/.test(e.textContent)), undefined, 5000);
  await page.waitForTimeout(300);
  const item = (label) => page.evaluate((label) => {
    const e = [...document.querySelectorAll(".bp3-menu li .bp3-menu-item")].find((x) => x.textContent.startsWith(label));
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, label);
  const plugins = (await item("Plugins")) ?? (await item("Extensions"));
  await page.mouse.move(plugins.x, plugins.y, { steps: 4 });
  await page.waitForTimeout(600);
  const entry = await item("Outline Tools: Merge selected blocks");
  c.check("Merge is in the multi-select menu", !!entry);
  await page.mouse.move(entry.x, plugins.y, { steps: 6 });
  await page.mouse.move(entry.x, entry.y, { steps: 6 });
  await page.mouse.click(entry.x, entry.y);
  await H.waitFor(page, () => !!document.querySelector(".olt-toast"), undefined, 5000);
  c.check("a selection dragged upwards merges in page order", JSON.stringify(await strings(u["Merge"])) === JSON.stringify(["Alpha Beta Gamma"]) && JSON.stringify(await strings(u["Alpha"])) === JSON.stringify(["Beta note"]), await strings(u["Merge"]));
  await addChild(u["Alpha"], "Added after the merge");
  await page.evaluate(() => [...document.querySelectorAll(".olt-toast button")].find((b) => /Undo|撤销/.test(b.textContent))?.click());
  const told = await H.waitFor(page, () => /changed since the operation|之后有改动/.test(document.querySelector(".olt-toast")?.textContent ?? ""), undefined, 5000);
  c.check("the Undo button explains why it refused, and the merge stays", told && JSON.stringify(await strings(u["Alpha"])) === JSON.stringify(["Beta note", "Added after the merge"]));
  if (mediaDir) await H.lightAndDark(page, `${mediaDir}/e2e-undo-refused`);

  // The same merge undone while untouched.
  const [a, b] = [u["pear"], u["plum"]];
  const before = await dump();
  await op("merge", [a, b], " ", false);
  c.check("undoing a merge puts text, order and children back", (await undo()) === "merge" && withoutTimes(await dump()) === withoutTimes(before));
}

// Depot PR #1585, third review: surviving references, failed writes, exact duplicates, nested links.
async function thirdReview({ page, c, H }) {
  const demo = await H.demoPage(page, {
    title: "Outline Tools Safety Demo",
    plugin: "Outline Tools",
    demo: "references, failed writes, duplicates",
    blocks: [
      "Merge",
      ["Intro", "Beta", "Gamma", ["about Gamma"], "Delta"],
      "Videos",
      ["https://youtu.be/AbC123xyz", "https://youtu.be/aBc123xyz", "Watch later", "watch  Later", ["kid"]],
      "Draft one. Draft two. Draft three.",
      "milk, [[Outline Demo [[Q1]] draft, v2]], eggs",
      "Tree",
      ["a", ["a1", ["a2"]], "b"],
    ],
  });
  const u = demo.uids;
  await page.evaluate(([intro, beta, about, gamma]) => Promise.all([
    window.roamAlphaAPI.data.block.update({ block: { uid: intro, string: `see ((${beta}))` } }),
    window.roamAlphaAPI.data.block.update({ block: { uid: about, string: `about ((${gamma}))` } }),
  ]), [u["Intro"], u["Beta"], u["about Gamma"], u["Gamma"]]);
  await page.waitForTimeout(1200);
  const tree = () => page.evaluate((uid) => {
    const walk = (b) => [b[":block/uid"], b[":block/string"], (b[":block/children"] ?? []).sort((x, y) => x[":block/order"] - y[":block/order"]).map(walk)];
    return JSON.stringify(walk(window.roamAlphaAPI.pull("[:block/uid :block/string :block/order {:block/children ...}]", [":block/uid", uid])));
  }, demo.uid);
  const strings = (uid) => page.evaluate((uid) => (window.roamAlphaAPI.pull("[{:block/children [:block/string :block/order]}]", [":block/uid", uid])?.[":block/children"] ?? []).sort((a, b) => a[":block/order"] - b[":block/order"]).map((b) => b[":block/string"]), uid);
  /** Runs an operation; with `failing`, the nth write of the page's block API is rejected. */
  const op = (name, args, failing = 0) => page.evaluate(async ([api, name, args, failing]) => {
    const block = window.roamAlphaAPI.data.block;
    const names = ["create", "update", "move", "delete"];
    const originals = names.map((n) => block[n]);
    let calls = 0;
    try {
      names.forEach((n, i) => (block[n] = (...a) => (++calls === failing ? Promise.reject(new Error("simulated failure")) : originals[i](...a))));
      return { result: await window[api].ops[name](...args), calls };
    } catch (e) {
      return { error: e.message, calls };
    } finally {
      names.forEach((n, i) => (block[n] = originals[i]));
    }
  }, [API, name, args, failing]);

  const before = await tree();
  const outcomes = [];
  for (const [name, args, failing] of [
    ["split", [u["Draft one. Draft two. Draft three."], "sentences", "siblings"], 2],
    ["split", [u["Draft one. Draft two. Draft three."], "sentences", "siblings"], 3],
    ["merge", [[u["Intro"], u["Beta"], u["Gamma"], u["Delta"]], " ", true], 3],
    ["dedupe", [u["Videos"]], 2],
    ["flatten", [u["Tree"]], 3],
  ]) {
    const { error, calls } = await op(name, args, failing);
    await page.waitForTimeout(700);
    outcomes.push({ name, failing, error, failed: calls >= failing, restored: (await tree()) === before });
  }
  c.check("an operation whose write fails partway puts everything back (PR #1585)", outcomes.every((o) => o.failed && o.error === "simulated failure" && o.restored), outcomes);

  const refused = await op("merge", [[u["Intro"], u["Beta"], u["Gamma"], u["Delta"]], " ", false]);
  c.check("merge counts references from selected blocks and from a block's own child (PR #1585)", refused.error === "referenced:2", refused);
  await op("merge", [[u["Intro"], u["Beta"], u["Gamma"], u["Delta"]], " ", true]);
  await page.waitForTimeout(800);
  const merged = await strings(u["Merge"]);
  const kept = await strings(u["Intro"]);
  c.check("…and keeps those blocks as children, so no reference breaks", JSON.stringify(merged) === JSON.stringify([`see ((${u["Beta"]})) Delta`]) && JSON.stringify(kept) === JSON.stringify(["Beta", "Gamma"]), { merged, kept });

  const { result } = await op("dedupe", [u["Videos"]]);
  await page.waitForTimeout(800);
  const videos = await strings(u["Videos"]);
  c.check("dedupe keeps addresses that differ only by case, and still ignores the case of words (PR #1585)", result.removed === 1 && JSON.stringify(videos) === JSON.stringify(["https://youtu.be/AbC123xyz", "https://youtu.be/aBc123xyz", "Watch later"]), { result, videos });

  await op("split", [u["milk, [[Outline Demo [[Q1]] draft, v2]], eggs"], "comma", "children"]);
  await page.waitForTimeout(800);
  const pieces = await strings(u["milk, [[Outline Demo [[Q1]] draft, v2]], eggs"]);
  c.check("split by comma keeps a nested page name whole (PR #1585)", JSON.stringify(pieces) === JSON.stringify(["[[Outline Demo [[Q1]] draft, v2]]", "eggs"]), pieces);
}

// Depot PR #1585, follow-ups after approval.
async function followUps({ page, c, H, mediaDir }) {
  const split = "map https://maps.example.com/@48.85,2.35,12z, 1,200 steps, done";
  const code = ["```javascript\nif (x) {\n  y();\n}\n```", "```javascript\nif (x) {\n    y();\n}\n```"];
  const demo = await H.demoPage(page, {
    title: "Outline Tools Follow-ups Demo",
    plugin: "Outline Tools",
    demo: "late children, exact duplicates, undo of sort and numbering",
    blocks: ["Late", ["note", "Note", ["m1", "m2"]], "Exact", [...code, "$$X$$", "$$x$$"], "Sort me", ["c", "a", "b"], "Steps", ["first", "second"], split],
  });
  const u = demo.uids;
  await page.evaluate((uid) => window.roamAlphaAPI.ui.mainWindow.openPage({ page: { uid } }), demo.uid);
  await page.waitForTimeout(1200);
  const strings = (uid) => page.evaluate((uid) => (window.roamAlphaAPI.pull("[{:block/children [:block/string :block/order]}]", [":block/uid", uid])?.[":block/children"] ?? []).sort((a, b) => a[":block/order"] - b[":block/order"]).map((b) => b[":block/string"]), uid);
  const op = (name, ...args) => page.evaluate(async ([api, name, args]) => {
    try {
      return { result: await window[api].ops[name](...args) };
    } catch (e) {
      return { error: e.message };
    }
  }, [API, name, args]);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // Another device adds a child to the duplicate after its children were moved.
  const late = await page.evaluate(async ([api, parent, dup]) => {
    const block = window.roamAlphaAPI.data.block;
    const move = block.move;
    let calls = 0;
    try {
      block.move = async (...args) => {
        await move(...args);
        if (++calls === 2) await block.create({ location: { "parent-uid": dup, order: "last" }, block: { string: "written meanwhile" } });
      };
      await window[api].ops.dedupe(parent);
      return { calls };
    } catch (e) {
      return { calls, error: e.message };
    } finally {
      block.move = move;
    }
  }, [API, u["Late"], u["Note"]]);
  await page.waitForTimeout(800);
  const [kept, own] = [await strings(u["Late"]), await strings(u["Note"])];
  c.check("dedupe keeps a block that got a child in the meantime (PR #1585)", /new children/.test(late.error ?? "") && same(kept, ["note", "Note"]) && same(own, ["m1", "m2", "written meanwhile"]), { late, kept, own });

  const exact = await op("dedupe", u["Exact"]);
  c.check("dedupe keeps code that differs in indentation and math that differs in case (PR #1585)", exact.result?.removed === 0 && (await strings(u["Exact"])).length === 4, exact);

  await op("split", u[split], "comma", "children");
  await page.waitForTimeout(600);
  c.check("split by comma keeps addresses and 1,200 whole (PR #1585)", same(await strings(u[split]), ["1,200 steps", "done"]), await strings(u[split]));

  await op("sort", u["Sort me"], "az");
  await page.waitForTimeout(500);
  await page.evaluate(([uid, parent]) => window.roamAlphaAPI.data.block.move({ location: { "parent-uid": parent, order: "last" }, block: { uid } }), [u["a"], u["Sort me"]]);
  await page.waitForTimeout(500);
  const undone = await op("undo");
  c.check("undo refuses to overwrite an order changed by hand (PR #1585)", /changed since/.test(undone.error ?? "") && same(await strings(u["Sort me"]), ["b", "c", "a"]), undone);

  // Toggle numbered from the block menu, then Undo from its message.
  const view = () => page.evaluate((uid) => String(window.roamAlphaAPI.pull("[:children/view-type]", [":block/uid", uid])?.[":children/view-type"] ?? "bullet").replace(":", ""), u["Steps"]);
  const bullet = await page.evaluate(() => {
    const row = [...document.querySelectorAll(".roam-article .rm-block-main")].find((e) => e.querySelector(".rm-block-text")?.textContent.trim() === "Steps");
    row.scrollIntoView({ block: "center" });
    const b = row.querySelector(".rm-bullet").getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  await page.mouse.click(bullet.x, bullet.y, { button: "right" });
  const item = (label) => page.evaluate((label) => {
    const e = [...document.querySelectorAll(".bp3-menu li .bp3-menu-item")].find((x) => x.textContent.startsWith(label));
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, label);
  await H.waitFor(page, () => [...document.querySelectorAll(".bp3-menu li .bp3-menu-item")].some((e) => /^(Plugins|Extensions)/.test(e.textContent)), undefined, 5000);
  await page.waitForTimeout(300);
  const plugins = (await item("Plugins")) ?? (await item("Extensions"));
  await page.mouse.move(plugins.x, plugins.y, { steps: 4 });
  await page.waitForTimeout(600);
  const entry = await item("Outline Tools: Toggle numbered children");
  await page.mouse.move(entry.x, plugins.y, { steps: 6 });
  await page.mouse.move(entry.x, entry.y, { steps: 6 });
  await page.mouse.click(entry.x, entry.y);
  await H.waitFor(page, () => /numbered list|编号列表/.test(document.querySelector(".olt-toast")?.textContent ?? ""), undefined, 5000);
  await page.waitForTimeout(400);
  const on = await view();
  if (mediaDir) await H.lightAndDark(page, `${mediaDir}/e2e-numbered`);
  await page.evaluate(() => [...document.querySelectorAll(".olt-toast button")].find((b) => /Undo|撤销/.test(b.textContent))?.click());
  await page.waitForTimeout(1000);
  c.check("Toggle numbered can be undone from its message (PR #1585)", on === "numbered" && (await view()) === "bullet", { on, after: await view() });
}
