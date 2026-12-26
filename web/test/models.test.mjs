import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { importTs } from "../import-ts.mjs";

const rules = JSON.parse(await readFile(new URL("../public/data/rules.json", import.meta.url), "utf8"));
const { Rng, defaultRandom, setDefaultRandom, randomInt, randomBetween } = await importTs("./src/rng.ts");
const { baseBugStats, applyBugMods, comboTargetPos, comboTargetHit, helperHungerTotal, helperChance, pickBugSpec } =
  await importTs("./src/bug-model.ts");
const { fillOrders, replaceSold, randomBouquet, orderPrice } = await importTs("./src/bouquet-model.ts");
const { owlExp, neptunStrike, clockSlow, altarPrize, hornSummon } = await importTs("./src/statue-effect.ts");

test("Rng: детерминированная последовательность, снимок состояния и восстановление", () => {
  const a = new Rng(12345);
  const b = new Rng(12345);
  const seqA = Array.from({ length: 10 }, () => a.next());
  const seqB = Array.from({ length: 10 }, () => b.next());
  assert.deepEqual(seqA, seqB);
  assert.ok(seqA.every((x) => x >= 0 && x < 1));
  const other = new Rng(54321);
  assert.notDeepEqual(seqA, Array.from({ length: 10 }, () => other.next()));

  const c = new Rng(777);
  c.next();
  const snap = c.snapshot();
  const expected = [c.next(), c.next(), c.next()];
  const d = new Rng(1);
  d.restore(snap);
  assert.deepEqual([d.next(), d.next(), d.next()], expected);
  d.restore("bad");
  assert.ok(d.next() >= 0 && d.next() < 1);
});

test("Rng: int/between/pick/chance и ограничения", () => {
  const rng = new Rng(42);
  for (let i = 0; i < 50; i++) {
    const n = rng.int(5);
    assert.ok(Number.isInteger(n) && n >= 0 && n < 5);
    const x = rng.between(2, 4);
    assert.ok(x >= 2 && x < 4);
  }
  assert.ok(["a", "b", "c"].includes(rng.pick(["a", "b", "c"])));
  assert.throws(() => rng.pick([]));
  assert.equal(rng.chance(0), false);
  assert.equal(rng.chance(1), true);
  assert.equal(randomInt(3, () => 0), 0);
  assert.equal(randomInt(3, () => 0.999), 2);
  assert.equal(randomBetween(10, 20, () => 0.5), 15);
});

test("bug-model: базовые характеристики, модификаторы и округления как в exe", () => {
  const def = rules.bugs.snail;
  const stats = baseBugStats(def, 1.5);
  assert.equal(stats.life, (def.life ?? 1) * 1.5);
  assert.equal(stats.maxLife, stats.life);
  assert.equal(stats.speed, def.speed ?? 40);
  assert.equal(stats.attack, def.attack ?? 1);
  assert.equal(stats.exp, def.exp ?? 0);
  assert.equal(stats.prizeMul, def.prize_k ?? 1);

  const mods = { level: 2, life: 3, speed: 2, prizes: 4, attack: 2 };
  const modded = applyBugMods(baseBugStats(def, 1), mods);
  assert.equal(modded.bugLevel, 2);
  assert.equal(modded.life, (def.life ?? 1) * 3);
  assert.equal(modded.maxLife, modded.life);
  assert.equal(modded.exp, Math.trunc((def.exp ?? 0) * (1 + 3 / 3 + 2 / 3)));
  assert.equal(modded.speed, Math.trunc((def.speed ?? 40) * 2 + 0.5));
  assert.equal(modded.attack, Math.trunc((def.attack ?? 1) * 2 + 0.5));
  assert.equal(modded.prizes, 4);
});

test("bug-model: мишень комбо, голод Робина, шансы и выбор вредителя", () => {
  assert.deepEqual(comboTargetPos(25, () => 0), [-25, -50]);
  assert.deepEqual(comboTargetPos(25, () => 0.999), [-1, -26]);
  assert.equal(comboTargetHit(null, 100, 100), true);
  assert.equal(comboTargetHit({ x: 0, y: 0 }, 0, 0), true);
  assert.equal(comboTargetHit({ x: 0, y: 0 }, 24, 24), true);
  assert.equal(comboTargetHit({ x: 0, y: 0 }, 25, 10), false);
  assert.equal(comboTargetHit({ x: 0, y: 0 }, -1, 10), false);

  const h = rules.helper;
  assert.equal(helperHungerTotal(h, "hardcore", () => 0), Math.round(h.hunger_min));
  assert.equal(helperHungerTotal(h, "hardcore", () => 0.999), Math.round(h.hunger_max));
  assert.equal(helperHungerTotal(h, "casual", () => 0), Math.round(h.hunger_min) * 10);
  assert.equal(helperChance(h, 0), h.start_skill_prob);
  assert.equal(helperChance(h, 3), h.start_skill_prob + h.per_level_skill_prob * 3);

  assert.equal(pickBugSpec(["a", "b"], () => 0), "a");
  assert.equal(pickBugSpec(["a", "b"], () => 0.9), "b");
  assert.equal(pickBugSpec([], () => 0), undefined);
});

test("bouquet-model: фиксированные заказы, случайный букет, продажа места и цена", () => {
  const fixedRules = { ...rules, bouquets: [["p_romashka_1", "p_romashka_1", "p_romashka_1"]], bouquet_random: null };
  const state = { next: 0, orders: [], done: 0 };
  const ctx = { day: 1, storage: new Map(), random: () => 0.5 };
  fillOrders(fixedRules, state, ctx);
  assert.equal(state.orders.length, 4);
  for (const o of state.orders) {
    assert.deepEqual(o.items, ["p_romashka_1", "p_romashka_1", "p_romashka_1"]);
    assert.deepEqual(o.placed, [null, null, null]);
  }
  // место проданного: снимает placed и ставит новый заказ
  state.orders[0].placed = ["p_romashka_1", null, null];
  replaceSold(fixedRules, state, 0, ctx);
  assert.deepEqual(state.orders[0].placed, [null, null, null]);

  // случайный букет по весам и дням: кандидаты только со склада
  const storage = new Map([["p_romashka_1", 2], ["p_rose_1", 1]]);
  const first = randomBouquet(rules, { day: 0, storage, random: () => 0 });
  assert.ok(first);
  assert.equal(first.length, 3);
  assert.ok(first.every((p) => storage.has(p)));
  const empty = randomBouquet(rules, { day: 0, storage: new Map(), random: () => 0 });
  assert.equal(empty, null);
  const noRandomRules = { ...rules, bouquet_random: null, bouquets: [] };
  assert.equal(randomBouquet(noRandomRules, { day: 0, storage, random: () => 0 }), null);
  const noOrder = { next: 0, orders: [{ items: ["x"], placed: [null] }, { items: [], placed: [] }, { items: [], placed: [] }, { items: [], placed: [] }], done: 0 };
  fillOrders(noRandomRules, noOrder, { day: 0, storage, random: () => 0 });
  assert.deepEqual(noOrder.orders[1].items, []);

  const order = { items: ["p_romashka_1", "p_romashka_2", "p_rose_1"], placed: [null, null, null] };
  const base = rules.products.p_romashka_1.price + rules.products.p_romashka_2.price + rules.products.p_rose_1.price;
  const size3K = rules.bouquet_sizes?.["3"]?.price_k ?? 1;
  assert.equal(orderPrice(rules, order, (x) => Math.floor(x)), Math.floor(base * rules.bouquet_price_k * size3K));
  const size5 = { items: ["p_romashka_1", "p_romashka_1", "p_romashka_1", "p_romashka_1", "p_romashka_1"], placed: [] };
  assert.equal(
    orderPrice(rules, size5, (x) => x),
    rules.products.p_romashka_1.price * 5 * rules.bouquet_price_k * rules.bouquet_sizes["5"].price_k,
  );
});

test("statue-effect: формулы статуй и броски из params", () => {
  assert.equal(owlExp({ exp: 10 }, 0.5), 6);
  assert.equal(owlExp({ exp: 10 }, 1), 11);
  assert.deepEqual(neptunStrike({ min_damage: 4, max_damage: 8, prize_k: 2 }, () => 0), { damage: 4, prizeK: 2 });
  assert.deepEqual(neptunStrike({ min_damage: 8, max_damage: 4, prize_k: 0 }, () => 0.5), { damage: 6, prizeK: 0 });
  assert.deepEqual(clockSlow({ slow_k: 2, max_activete_time: 5 }), { slow: 2, duration: 5 });
  assert.deepEqual(clockSlow({}), { slow: 1, duration: 0 });
  const seq = [0.6, 0.5, 0.5];
  assert.deepEqual(altarPrize({ items: "exp_1; gold_1", position: "100;200", drop_offset: "10;20" }, () => seq.shift() ?? 0),
    { name: "gold_1", x: 105, y: 210 });
  assert.equal(altarPrize({ items: "" }, () => 0), null);
  assert.equal(altarPrize({ items: "exp_1", position: "bad" }, () => 0), null);
  assert.deepEqual(hornSummon({ min_bugs: 1, max_bugs: 3, bugs: "snail; ant", prize_k: 4 }, () => 0.5),
    { left: 2, specs: ["snail", "ant"], prizeK: 4 });
});

test("косметический ГПСЧ: defaultRandom подменяется для тестов и возвращается к Math.random", () => {
  const seq = [0.1, 0.9];
  setDefaultRandom(() => seq.shift() ?? 0);
  try {
    assert.equal(defaultRandom(), 0.1);
    assert.equal(defaultRandom(), 0.9);
  } finally {
    setDefaultRandom();
  }
  const x = defaultRandom();
  assert.ok(x >= 0 && x < 1);
});
