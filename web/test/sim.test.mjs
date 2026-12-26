import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { importTs } from "../import-ts.mjs";

const rules = JSON.parse(await readFile(new URL("../public/data/rules.json", import.meta.url), "utf8"));
const { Game, MemoryStore, ActionCombo, DayTimer, WellControl, bonusTier, comboDamage, dayWarning, rollDayWeather, wellDef, wellImage, wellOffer, wellName, ECONOM_POUR_LEFT, ECONOM_POUR_MULT, locationRules } = await importTs("./check-entry.ts");

test("покупки и продажи фермы — методы Game, без Pixi", () => {
  const g = new Game(rules, { store: new MemoryStore(), profile: "4" });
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

test("продажа продуктов и букетов идёт через методы Game", () => {
  const g = new Game(rules, { store: new MemoryStore(), profile: "4" });
  g.gold = 0;
  g.storage.set("p_romashka_1", 3);
  const unit = g.sellPrice(rules.products.p_romashka_1.price);
  assert.deepEqual(g.sellProduct("p_romashka_1", 2), { count: 2, earned: unit * 2 });
  assert.equal(g.storage.get("p_romashka_1"), 1);
  assert.equal(g.gold, unit * 2);
  assert.deepEqual(g.sellProduct("p_romashka_1", 0), { count: 0, earned: 0 });
  assert.deepEqual(g.sellProduct("p_romashka_1", 99), { count: 1, earned: unit });
  assert.equal(g.storage.get("p_romashka_1"), 0);
  assert.equal(g.gold, unit * 3);

  const b = new Game(rules, { store: new MemoryStore(), profile: "4" });
  b.gold = 0;
  b.bouquets.done = 0;
  b.autoSold = 0;
  b.bouquets.orders[0] = { items: ["p_romashka_1", "p_romashka_1", "p_romashka_1"], placed: [null, null, null] };
  const price = b.orderPrice(b.bouquets.orders[0]);
  assert.equal(b.sellBouquet(0), price);
  assert.equal(b.gold, price);
  assert.equal(b.bouquets.done, 1);
  assert.equal(b.autoSold, 3);
  assert.equal(b.sellBouquet(99), 0);
});

test("модели дня: погода, предупреждения, бонусы и серия ударов", () => {
  assert.equal(rollDayWeather(4, () => 0.99), "normal");
  assert.equal(rollDayWeather(5, () => 0), "normal");
  assert.equal(rollDayWeather(5, () => 0.4), "sun");
  assert.equal(rollDayWeather(5, () => 0.99), "rain");
  assert.equal(dayWarning(3, 2, 10), "low_water");
  assert.equal(dayWarning(3, 3, 0), "full_storage");
  assert.equal(dayWarning(3, 3, 2), "low_storage_capacity");
  assert.equal(dayWarning(3, 3, 3), null);
  assert.deepEqual(bonusTier(0.2), { within: 0.5, suffix: "_best", mult: 4 });
  assert.deepEqual(bonusTier(0.6), { within: 0.75, suffix: "_good", mult: 3 });
  assert.deepEqual(bonusTier(0.99), { within: 1, suffix: "", mult: 2 });
  assert.equal(bonusTier(1), null);
  assert.equal(ECONOM_POUR_LEFT, 3);
  assert.equal(ECONOM_POUR_MULT, 2);
  const set = [{ count: 3, damage: 1.5 }, { count: 5, damage: 2 }];
  assert.equal(comboDamage(2, set), 1);
  assert.equal(comboDamage(3, set), 1.5);
  assert.equal(comboDamage(5, set), 2);
});

test("wellDef/wellImage: уровень колодца и его картинка", () => {
  const g = new Game(rules, { store: new MemoryStore(), profile: "4" });
  assert.equal(wellOffer(rules, g).name, "well_00");
  assert.equal(wellDef(rules, g).price, rules.well_items.well_00.price);
  g.well = true;
  g.wellLevel = 1;
  assert.equal(wellName(rules, g), "well_00");
  assert.equal(wellDef(rules, g).price, rules.well_items.well_00.price);
  assert.equal(wellImage(rules, "well_00"), "wellimg_well_00");
  g.wellLevel = 2;
  assert.equal(wellName(rules, g), "well_02");
  assert.equal(wellDef(rules, g).price, rules.well_items.well_02.price);
  assert.equal(wellImage(rules, "well_02"), "wellimg_well_02");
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

test("ActionCombo: ступени бонуса, серия и раздельный сброс сбора/полива", () => {
  const c = new ActionCombo();
  assert.deepEqual(c.hit("gather", 0.1), { suffix: "_best", mult: 4, count: 1 });
  assert.deepEqual(c.hit("gather", 0.4), { suffix: "_best", mult: 4, count: 2 });
  assert.deepEqual(c.hit("gather", 0.6), { suffix: "_good", mult: 3, count: 3 });
  assert.deepEqual(c.hit("gather", 0.9), { suffix: "", mult: 2, count: 4 });
  assert.equal(c.hit("gather", 1), null);
  assert.equal(c.hit("gather", 1.5), null);
  assert.deepEqual(c.hit("pour", 0.2), { suffix: "_best", mult: 4, count: 1 });
  c.miss("gather");
  assert.deepEqual(c.hit("gather", 0.2), { suffix: "_best", mult: 4, count: 1 });
  assert.deepEqual(c.hit("pour", 0.2), { suffix: "_best", mult: 4, count: 2 });
});

test("availableSeeds и cantAffordSeed: до shop_vegetation на первой ферме только стартовые растения", () => {
  const g = new Game(rules, { store: new MemoryStore(), profile: "4" });
  assert.deepEqual(g.availableSeeds(), ["romashka"]);
  g.gold = 0;
  assert.equal(g.cantAffordSeed(), true);
  g.gold = 20;
  assert.equal(g.cantAffordSeed(), false);
  g.marks.push("shop_vegetation");
  assert.deepEqual(g.availableSeeds(), [...rules.seeds]);
  assert.ok(g.availableSeeds().length > 1);
  // на другой локации ограничение первой фермы не действует
  g.marks = g.marks.filter((m) => m !== "shop_vegetation");
  g.switchLocation(2);
  assert.deepEqual(g.availableSeeds(), [...g.seeds]);
  assert.ok(g.availableSeeds().length > 1);
});
