import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const bundle = await build({
  configFile: false,
  logLevel: "silent",
  build: {
    lib: { entry: fileURLToPath(new URL("../src/state.ts", import.meta.url)), formats: ["es"] },
    write: false,
    minify: false,
  },
});
const { Game } = await import(`data:text/javascript;base64,${Buffer.from(bundle[0].output[0].code).toString("base64")}`);
const rules = JSON.parse(await readFile(new URL("../public/data/rules.json", import.meta.url), "utf8"));

const autosave = "iris-flower-save-v3:4";
const legacyAutosave = "iris-flower-save-v2:4";
const secondSlot = `${autosave}:slot2`;
let entries;
let writeError;

Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: (key) => entries.get(key) ?? null,
  setItem: (key, value) => {
    if (writeError) throw writeError;
    entries.set(key, value);
  },
} });

beforeEach(() => {
  entries = new Map([["iris-flower-profiles", JSON.stringify({ users: [{ id: "4", name: "Айрис" }], current: "4" })]]);
  writeError = null;
});

test("a failed manual save preserves existing slots and reports failure", () => {
  const game = new Game(rules);
  game.gold = 83;
  assert.equal(game.save([], 1), true);

  writeError = new DOMException("Storage full", "QuotaExceededError");
  game.gold = 94;
  assert.equal(game.save([], 1), false);
  assert.equal(game.save([], 2), false);
  assert.equal(Game.fromSave(rules, 1)?.gold, 83);
  assert.equal(entries.has(secondSlot), false);
});

test("a corrupt autosave rejects continue and a manual slot still loads", () => {
  const game = new Game(rules);
  game.gold = 83;
  assert.equal(game.save([], 1), true);

  for (const damaged of ["", "{", '{"version":3,"loc":1,"farms":{"1":{}}}']) {
    entries.set(autosave, damaged);
    assert.equal(Game.hasSave(), true);
    assert.equal(Game.fromSave(rules), null);
    assert.equal(entries.get(autosave), damaged);
    assert.equal(Game.fromSave(rules, 1)?.gold, 83);
  }

  entries.delete(autosave);
  assert.equal(Game.hasSave(), false);
  assert.equal(Game.hasManualSave(), true);
});

test("current and legacy autosaves both load", () => {
  const game = new Game(rules);
  game.day = 8;
  game.gold = 83;
  assert.equal(game.save([]), true);
  assert.equal(Game.fromSave(rules)?.gold, 83);

  const current = JSON.parse(entries.get(autosave));
  entries.delete(autosave);
  entries.set(legacyAutosave, JSON.stringify({
    ...current,
    ...current.farms[1],
    version: 2,
    quests: current.questStates[1],
  }));
  assert.equal(Game.fromSave(rules)?.gold, 83);
  assert.deepEqual(Game.slotInfo(null), { day: 8, difficulty: "casual", at: 0 });
});

test("an accepted crab exam recovers its journal and waves from an older save", () => {
  const game = new Game(rules);
  game.switchLocation(3);
  game.quests.enabled.exams = ["c3e"];
  game.items.crab_claw = 57;
  game.bugItems.crab_claw = 0;
  game.save([], 1);

  const loaded = Game.fromSave(rules, 1);
  assert.equal(loaded.quests.pestsKey, "stage3");
  assert.deepEqual(loaded.quests.journal["location_3/exams"].tasks, [
    { item: "crab_claw", count: 60 },
    { item: "pineapple_3" },
  ]);
  assert.equal(loaded.items.crab_claw, 57);
  assert.equal(loaded.bugItems.crab_claw, 3);
  assert.equal(loaded.itemNeed("crab_claw"), 3);
});

test("loading the crab exam repairs a journal with the wrong claw count", () => {
  const game = new Game(rules);
  game.switchLocation(3);
  game.quests.enabled.exams = ["c3e"];
  game.quests.journal = {
    "location_3/exams": {
      person: "chief", location: "location_3", quest: "exams", tasks: [{ item: "crab_claw", count: 1 }],
    },
  };
  game.items.crab_claw = 1;
  game.bugItems.crab_claw = 0;
  game.save([]);

  const loaded = Game.fromSave(rules);
  assert.equal(loaded.items.crab_claw, 1);
  assert.equal(loaded.bugItems.crab_claw, 59);
  assert.equal(loaded.itemNeed("crab_claw"), 59);
});

test("loading a save before accepting the crab exam does not enable drops", () => {
  const game = new Game(rules);
  game.switchLocation(3);
  game.quests.enabled.exams = ["c3b"];
  game.save([]);

  const loaded = Game.fromSave(rules);
  assert.equal(loaded.quests.pestsKey, undefined);
  assert.equal(loaded.itemNeed("crab_claw"), 0);
});

test("loading an accepted doctor quest restores the remaining horns and the farm's next wave", () => {
  const game = new Game(rules);
  game.switchLocation(3);
  game.quests.enabled.weapon = ["wait"];
  game.items.small_bug_jaw = 5;
  game.arrivers[3] = { next: 10, groups: [{ bugs: ["krab"], delay: 0, wait: 0 }], wait: 1 };
  game.save([]);

  const loaded = Game.fromSave(rules);
  assert.deepEqual(loaded.arrivers[3], { next: 10, groups: [], wait: 0 });
  assert.deepEqual(loaded.quests.journal["location_3/weapon"].tasks, [{ item: "small_bug_jaw", count: 8 }]);
  assert.equal(loaded.items.small_bug_jaw, 5);
  assert.equal(loaded.bugItems.small_bug_jaw, 3);
  assert.equal(loaded.itemNeed("small_bug_jaw"), 3);
});

test("loading before the doctor assigns the quest does not enable horn drops", () => {
  const game = new Game(rules);
  game.switchLocation(3);
  game.quests.enabled.weapon = ["talk"];
  game.save([]);

  const loaded = Game.fromSave(rules);
  assert.equal(loaded.itemNeed("small_bug_jaw"), 0);
  assert.equal(loaded.bugItems.small_bug_jaw, undefined);
});

test("a downloaded game imports into a different profile and manual slot", () => {
  const original = new Game(rules);
  original.switchLocation(3);
  original.items.small_bug_jaw = 5;
  original.quests.enabled.weapon = ["wait"];
  const file = original.serialize([]);
  entries.set("iris-flower-profiles", JSON.stringify({ users: [{ id: "9", name: "Иви" }], current: "9" }));
  const imported = new Game(rules);
  assert.equal(imported.load(null, file), true);
  assert.equal(imported.save(imported.savedPlants, 2), true);
  const loaded = Game.fromSave(rules, 2);
  assert.equal(loaded.loc, 3);
  assert.equal(loaded.items.small_bug_jaw, 5);
  assert.equal(loaded.itemNeed("small_bug_jaw"), 3);
  assert.equal(Game.hasSave(), false);
  assert.equal(new Game(rules).load(null, '{"version":3}'), false);
});

test("loading restores drop limits from any journal task, not only crab/doctor", () => {
  const game = new Game(rules);
  game.items.snail_shell = 12;
  game.bugItems = {};
  game.questStates[1].journal = {
    "location_1/afterparty": {
      person: "explorer", location: "location_1", quest: "afterparty", tasks: [{ item: "snail_shell", count: 30 }],
    },
  };
  game.save([]);

  const loaded = Game.fromSave(rules);
  assert.equal(loaded.itemNeed("snail_shell"), 18);
  assert.equal(loaded.bugItems.snail_shell, 18);
});

test("loading moves legacy quest fields to Game and deletes them from the save", () => {
  const game = new Game(rules);
  game.gold = 77;
  const raw = JSON.parse(game.serialize([]));
  raw.questStates[1].marks = ["legacy_mark"];
  raw.questStates[1].items = { snail_shell: 4 };
  raw.questStates[1].bugItems = { snail_shell: 2 };
  raw.questStates[1].helper = true;
  raw.questStates[1].unlocks = ["old_unlock"];
  raw.farms[1].seeds = ["romashka; tree", "unknown"];
  raw.farms[1].owlLevel = 2;
  entries.set(autosave, JSON.stringify(raw));

  const loaded = Game.fromSave(rules);
  assert.equal(loaded.gold, 77);
  assert.ok(loaded.marks.includes("legacy_mark"));
  assert.equal(loaded.items.snail_shell, 4);
  assert.equal(loaded.bugItems.snail_shell, 2);
  assert.equal(loaded.helper, true);
  assert.deepEqual(loaded.seeds, ["romashka", "tree"]);
  assert.equal(loaded.statues.owl, 2);
  const q = loaded.questStates[1];
  for (const field of ["marks", "items", "bugItems", "helper", "unlocks"]) {
    assert.equal(field in q, false, `легаси-поле ${field} осталось в сохранении`);
  }
  assert.equal("owlLevel" in loaded.farms[1], false);
});
