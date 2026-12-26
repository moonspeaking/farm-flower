import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { importTs } from "../import-ts.mjs";

const rules = JSON.parse(await readFile(new URL("../public/data/rules.json", import.meta.url), "utf8"));
const { Game, MemoryStore, appGameContext, clearSave, fixedGameContext, fromSave, hasManualSave, hasSave, newGame, slotInfo } = await importTs("./check-entry.ts");
const { hasAutosave, hasManualSave: storeHasManualSave, readSlotInfo, clearAutosave } = await importTs("./src/saves.ts");
const { migrateLegacy } = await importTs("./src/save-migrations.ts");
const { profiles, currentProfile, createProfile, selectProfile, deleteProfile } = await importTs("./src/profiles.ts");
const { loadOptions, saveOptions } = await importTs("./src/options.ts");
const { loadScores, recordScore } = await importTs("./src/scores.ts");

test("Game работает с внедрённым хранилищем и профилем, без глобального localStorage", () => {
  const store = new MemoryStore();
  const opts = { store, profile: "7", seed: 42, now: () => 1700000000000 };
  const g = new Game(rules, opts);
  assert.equal(g.profile, "7");
  g.gold = 99;
  assert.equal(g.save([], 1), true);
  assert.ok(store.data.has("iris-flower-save-v4:7:slot1"));
  assert.equal(hasAutosave(store, "7"), false);
  assert.equal(storeHasManualSave(store, "7"), true);
  const ctx7 = fixedGameContext(store, "7");
  const ctx8 = fixedGameContext(store, "8");
  assert.equal(hasSave(ctx7), false);
  assert.equal(hasSave(ctx8), false);
  assert.equal(hasManualSave(ctx7), true);
  assert.equal(hasManualSave(ctx8), false);
  assert.deepEqual(readSlotInfo(store, "7", 1), { day: 1, difficulty: "casual", at: 1700000000000 });
  assert.equal(slotInfo(ctx7, 1).day, 1);
  assert.equal(slotInfo(ctx8, 1), null);
  const loaded = fromSave(rules, ctx7, 1);
  assert.equal(loaded.gold, 99);
  assert.equal(loaded.profile, "7");
  assert.equal(fromSave(rules, ctx8, 1), null);
  // ошибка записи не портит существующий слот
  g.gold = 123;
  store.set = () => {
    throw new Error("QuotaExceeded");
  };
  assert.equal(g.save([], 1), false);
  assert.equal(fromSave(rules, ctx7, 1).gold, 99);
  clearAutosave(store, "7");
});

test("состояние ГПСЧ сохраняется и продолжает ту же последовательность", () => {
  const store = new MemoryStore();
  const g1 = new Game(rules, { store, profile: "1", seed: 123 });
  assert.equal(g1.save([]), true);
  const expected = [g1.rng.next(), g1.rng.next(), g1.rng.next()];
  const g2 = fromSave(rules, fixedGameContext(store, "1"));
  assert.equal(g2.rng.next(), expected[0]);
  assert.equal(g2.rng.next(), expected[1]);
  assert.equal(g2.rng.next(), expected[2]);

  // два новых запуска с одним seed дают одинаковые заказы
  const prep = (g) => {
    g.storage.set("p_romashka_1", 5);
    g.storage.set("p_rose_1", 5);
    g.fillOrders();
    return g.bouquets.orders.map((o) => o.items);
  };
  const a = prep(new Game(rules, { store: new MemoryStore(), profile: "1", seed: 999 }));
  const b = prep(new Game(rules, { store: new MemoryStore(), profile: "1", seed: 999 }));
  assert.deepEqual(a, b);
});

test("migrateLegacy переносит легаси-поля квестов и чинит семена и ёмкости", () => {
  const target = {
    questStates: {
      1: { enabled: {}, status: {}, delays: {}, marks: ["m1", "m1", "m2"], items: { snail_shell: 4 }, bugItems: { snail_shell: 2 }, helper: true, unlocks: ["u"] },
    },
    marks: [],
    items: { "bad;key": 1 },
    bugItems: {},
    helper: false,
    seeds: ["romashka; tree", "unknown"],
    farms: { 2: { seeds: ["rose; rose", "nope"], barrels: 0, boxes: 0, owlLevel: 2, statues: {} } },
    boxes: 0,
  };
  migrateLegacy(target, rules);
  assert.deepEqual(target.marks, ["m1", "m2"]);
  assert.equal(target.items.snail_shell, 4);
  assert.equal(target.bugItems.snail_shell, 2);
  assert.equal("bad;key" in target.items, false);
  assert.equal(target.helper, true);
  assert.deepEqual(target.seeds, ["romashka", "tree"]);
  assert.deepEqual(target.farms[2].seeds, ["rose"]);
  assert.equal(target.farms[2].statues.owl, 2);
  assert.equal("owlLevel" in target.farms[2], false);
  assert.equal(target.farms[2].barrels, 1);
  assert.equal(target.farms[2].boxes, 1);
  assert.equal(target.boxes, 1);
  const q = target.questStates[1];
  for (const field of ["marks", "items", "bugItems", "helper", "unlocks"]) assert.equal(field in q, false, field);
});

test("профили работают через внедрённое хранилище: создание, дубли, выбор и удаление с сохранениями", () => {
  const store = new MemoryStore({ "iris-flower-save-v3": "legacy3", "iris-flower-save-v2": "legacy2" });
  assert.deepEqual(profiles(store), []);
  const first = createProfile("  Айрис  ", store);
  assert.deepEqual(first, { id: "0", name: "Айрис" });
  assert.equal(currentProfile(store).id, "0");
  // первый игрок забирает старые безымянные сохранения
  assert.equal(store.get("iris-flower-save-v3:0"), "legacy3");
  assert.equal(store.get("iris-flower-save-v2:0"), "legacy2");
  assert.equal(store.get("iris-flower-save-v3"), null);
  assert.equal(createProfile("айрис", store), null);
  assert.equal(createProfile("   ", store), null);
  const second = createProfile("Иви", store);
  assert.deepEqual(second, { id: "1", name: "Иви" });
  assert.equal(currentProfile(store).id, "1");
  selectProfile("0", store);
  assert.equal(currentProfile(store).id, "0");
  selectProfile("99", store);
  assert.equal(currentProfile(store).id, "0");

  store.set("iris-flower-save-v4:0", "auto");
  store.set("iris-flower-save-v4:0:slot1", "slot1");
  store.set("iris-flower-save-v4:0:slot2", "slot2");
  store.set("iris-flower-save-v4:1", "other");
  deleteProfile("0", store);
  assert.deepEqual(profiles(store).map((p) => p.id), ["1"]);
  assert.equal(currentProfile(store).id, "1");
  assert.equal(store.get("iris-flower-save-v4:0"), null);
  assert.equal(store.get("iris-flower-save-v4:0:slot1"), null);
  assert.equal(store.get("iris-flower-save-v3:0"), null);
  assert.equal(store.get("iris-flower-save-v4:1"), "other");
});

test("настройки и рекорды используют внедрённое хранилище и терпят порчу данных", () => {
  const store = new MemoryStore();
  assert.equal(loadOptions(store).music, 0.5);
  saveOptions({ music: 0.1, sound: 0.2, warnings: false, dayStats: true, sparkles: true, wide: true }, store);
  assert.deepEqual(loadOptions(store), { music: 0.1, sound: 0.2, warnings: false, dayStats: true, sparkles: true, wide: true });
  store.set("iris-flower-options", "{broken");
  assert.equal(loadOptions(store).music, 0.5);

  const defaults = loadScores(rules, store);
  assert.equal(defaults.length, rules.default_scores.length);
  assert.equal(defaults[0].name, rules.default_scores[0].name);
  const casual = recordScore(rules, "Айрис", 3, 1e9, false, "casual", store);
  assert.ok(casual.some((s) => s.name === "Айрис" && s.current === true && s.difficulty === "casual"));
  assert.equal(JSON.parse(store.get("iris-flower-scores")).length, casual.length);
  // другая сложность не затирает текущую запись лёгкой
  const hardcore = recordScore(rules, "Айрис", 2, 5, false, "hardcore", store);
  assert.ok(casual.every((s) => s.name !== "Айрис" || s.difficulty !== "hardcore"));
  assert.ok(hardcore.some((s) => s.name === "Айрис" && s.difficulty === "hardcore" && s.current === true));
  store.set("iris-flower-scores", "not json");
  assert.equal(loadScores(rules, store).length, rules.default_scores.length);
});

test("appGameContext: смена профиля переключает видимые сохранения и слоты", () => {
  const store = new MemoryStore();
  createProfile("Айрис", store); // id 0, текущий
  const ctx = appGameContext(store);
  const g = newGame(rules, ctx, { seed: 1 });
  assert.equal(g.profile, "0");
  g.gold = 55;
  assert.equal(g.save([]), true);
  assert.equal(hasSave(ctx), true);
  assert.equal(slotInfo(ctx, null).day, 1);

  createProfile("Иви", store); // id 1, становится текущим
  assert.equal(hasSave(ctx), false);
  assert.equal(fromSave(rules, ctx), null);
  assert.equal(slotInfo(ctx, null), null);

  selectProfile("0", store);
  assert.equal(fromSave(rules, ctx).gold, 55);
  clearSave(ctx);
  assert.equal(hasSave(ctx), false);
});
