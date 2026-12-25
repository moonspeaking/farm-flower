import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { beforeEach, test } from "node:test";
import { importTs } from "./bundle.mjs";

const rules = JSON.parse(await readFile(new URL("../public/data/rules.json", import.meta.url), "utf8"));
const { Game, DayTimer, WellControl, locationRules } = await importTs("../check-entry.ts");

let entries = new Map();
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: (key) => entries.get(key) ?? null,
  setItem: (key, value) => entries.set(key, value),
  removeItem: (key) => entries.delete(key),
} });
beforeEach(() => {
  entries = new Map([["iris-flower-profiles", JSON.stringify({ users: [{ id: "4", name: "Айрис" }], current: "4" })]]);
});

test("покупки и продажи фермы — методы Game, без Pixi", () => {
  const g = new Game(rules);
  g.gold = 1000;
  assert.equal(g.buySeed("romashka"), true);
  assert.equal(g.gold, 980); // price_buy 20
  assert.equal(g.buySeed("no_such_seed"), false);
  const sold = g.sellPlant("romashka");
  assert.equal(sold, 10); // price_sell 10
  assert.equal(g.gold, 990);

  assert.equal(g.buyRidge(0), true);
  assert.equal(g.gold, 940); // грядка 50
  assert.deepEqual(g.boughtRidges, [0]);
  assert.equal(g.buyRidge(0), false);
  assert.equal(g.gold, 940);

  assert.equal(g.boxes, 1);
  const boxesPrice = g.buyPrice(rules.product_storage[1].price);
  assert.equal(g.buyStorage("boxes"), true);
  assert.equal(g.boxes, 2);
  assert.equal(g.gold, 940 - boxesPrice);
  g.quests.maxBoxes = 2;
  assert.equal(g.buyStorage("boxes"), false); // предел из квеста
  assert.equal(g.boxes, 2);

  // вода: бочки 1 уровня вмещают 8 л
  g.water = 7;
  g.gold = 100;
  assert.equal(g.buyWater(5), 1);
  assert.equal(g.water, 8);
  assert.equal(g.gold, 98); // 2 монеты за литр
  assert.equal(g.buyWater(1), 0); // бочки полны
  assert.equal(g.buyStorage("barrels"), true);
  assert.equal(g.barrels, 2);
  g.water = 0;
  g.gold = 100;
  assert.equal(g.buyWater(3), 3);
  assert.equal(g.water, 3);
  assert.equal(g.gold, 94);

  // колодец продаётся с 10-го дня (метка shop_well)
  g.day = 10;
  g.gold = 1000;
  const wellPrice = g.buyPrice(rules.well_items[rules.well_object.well].price ?? rules.well.price);
  assert.equal(g.wellPrice, wellPrice);
  assert.equal(g.buyWell(), true);
  assert.equal(g.well, true);
  assert.equal(g.wellLevel, 1);
  assert.equal(g.gold, 1000 - wellPrice);

  // сова: первый уровень требует метку shop_owl_1, цена 0; следующий — shop_owl_2
  g.marks.push("shop_owl_1");
  assert.equal(g.statueCanBuy("owl"), true);
  assert.equal(g.buyStatue("owl"), true);
  assert.equal(g.statues.owl, 1);
  assert.equal(g.buyStatue("owl"), false); // нет shop_owl_2
  g.marks.push("shop_owl_2");
  const owl2 = rules.statues.owl.levels[1].price;
  g.gold = 1000;
  assert.equal(g.buyStatue("owl"), true);
  assert.equal(g.statues.owl, 2);
  assert.equal(g.gold, 1000 - g.buyPrice(owl2));
});

test("DayTimer: конец дня, секундный тик и доля стрелки", () => {
  const d = new DayTimer();
  d.start(10);
  assert.equal(d.frac(10), 0);
  assert.deepEqual(d.tick(4), { tick: null, ended: false });
  assert.deepEqual(d.tick(1), { tick: 5, ended: false });
  assert.deepEqual(d.tick(0.2), { tick: null, ended: false });
  assert.deepEqual(d.tick(0.9), { tick: 4, ended: false });
  assert.equal(d.left, 3.9);
  assert.equal(d.frac(10), 1 - 3.9 / 10);
  assert.deepEqual(d.tick(3.8), { tick: 1, ended: false });
  const end = d.tick(0.2);
  assert.equal(end.ended, true);
  assert.equal(end.tick, null);
});

test("WellControl: наполнение, пауза после нажатия и вместимость бочек", () => {
  const w = { fill_time: 1, water_capacity: 5, delay: 20 };
  const well = new WellControl();
  well.startDay(w);
  assert.equal(well.liters(w), 5);
  assert.equal(well.frac(w), 1);
  assert.equal(well.take(w, 3), 3); // свободного места только 3 л
  assert.equal(well.liters(w), 0);
  assert.equal(well.cooldown, 20);
  well.update(5, w);
  assert.equal(well.progress, 0); // пауза ещё идёт
  well.update(15, w);
  assert.equal(well.cooldown, 0);
  well.update(0.5, w);
  assert.equal(well.liters(w), 3); // round(0.5 / 1 * 5) = 3
  assert.equal(well.take(w, 10), 3);
  well.update(20, w);
  well.update(1, w);
  assert.equal(well.liters(w), 5);
  assert.equal(well.take(w, 0), 0); // нет места — ведро не опустошается
  assert.equal(well.liters(w), 5);
  assert.equal(well.cooldown, 0);
});

test("правила локаций кэшируются по набору правил и не меняют базу", () => {
  const base = structuredClone(rules);
  const l3 = locationRules(base, 3);
  assert.equal(l3.location, 3);
  assert.equal(locationRules(base, 3), l3);
  const other = structuredClone(rules);
  const otherL3 = locationRules(other, 3);
  assert.notEqual(otherL3, l3);
  assert.notEqual(otherL3.quests, l3.quests);
  assert.equal(Object.isFrozen(l3), true);
});
