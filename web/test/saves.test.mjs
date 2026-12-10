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
  assert.equal(loaded.itemNeed("crab_claw"), 3);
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
