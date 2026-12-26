import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { importTs } from "../import-ts.mjs";

const rules = JSON.parse(await readFile(new URL("../public/data/rules.json", import.meta.url), "utf8"));
const { PlantSim, CACTUS_WATER } = await importTs("./src/plant.ts");

const env = (overrides = {}) => ({ lifeMul: 1, hungerK: 1, produceK: () => 1, random: () => 0.5, ...overrides });

function make(name, opts = {}) {
  const hooks = opts.hooks ?? {};
  const events = [];
  const record = (kind) => (...args) => events.push([kind, ...args]);
  const allHooks = {
    windowMissed: record("windowMissed"),
    spareDry: () => false,
    hungry: record("hungry"),
    grew: record("grew"),
    appeared: record("appeared"),
    died: record("died"),
    ...hooks,
  };
  const sim = new PlantSim(name, rules, opts.env ?? env(), opts.save, allHooks);
  return { sim, events };
}

test("PlantSim: таймеры жажды и плода по границам hunger/product с множителями", () => {
  const def = rules.vegetations.romashka;
  const lo = new PlantSim("romashka", rules, env({ random: () => 0 }));
  assert.equal(lo.thirstTotal, Math.round(def.hunger_min));
  assert.equal(lo.produceTotal, Math.round(def.min_product_delay));
  const hi = new PlantSim("romashka", rules, env({ random: () => 0.999999 }));
  // верхняя граница не включается (random < 1), поэтому проверяем близость
  assert.ok(Math.abs(hi.thirstTotal - def.hunger_max) < 0.001);
  assert.ok(Math.abs(hi.produceTotal - def.max_product_delay) < 0.001);

  const scaled = new PlantSim("romashka", rules, env({ random: () => 0, lifeMul: 2, hungerK: 1.2, produceK: () => 0.5 }));
  assert.equal(scaled.maxLife, def.life * 2);
  assert.equal(scaled.thirstTotal, Math.round(def.hunger_min * 1.2));
  assert.equal(scaled.produceTotal, Math.round(def.min_product_delay * 0.5));
});

test("PlantSim: восстановление из сохранения и сохранение состояния", () => {
  const saved = {
    name: "romashka", thirstLost: 1, damage: 2, thirstIn: 5, thirstTotal: 20, produceIn: 3, produceTotal: 10,
    harvested: 4, pours: 2, products: ["p_romashka_1"],
  };
  const sim = new PlantSim("romashka", rules, env(), saved);
  assert.equal(sim.thirstIn, 5);
  assert.equal(sim.produceIn, 3);
  assert.equal(sim.harvested, 4);
  assert.equal(sim.pours, 2);
  assert.deepEqual(sim.products, ["p_romashka_1"]);
  assert.equal(sim.ripeFor[0], Infinity);
  assert.deepEqual(sim.save(), saved);
  assert.equal(CACTUS_WATER, 3);
});

test("PlantSim: жажда, окна быстрых действий и голод", () => {
  const { sim, events } = make("romashka");
  sim.thirstIn = sim.thirstTotal / 2 + 0.2;
  sim.update(0.1); // ещё не меньше половины
  assert.equal(events.length, 0);
  assert.equal(sim.thirsty, false);
  sim.update(0.2); // перешли порог половины
  assert.deepEqual(events, [["hungry"]]);
  assert.equal(sim.thirsty, true);
  // окно быстрого полива: ждёт > 1 с
  sim.update(1.1);
  assert.deepEqual(events.at(-1), ["windowMissed", "pour"]);
});

test("PlantSim: засыхание, прощение первого раза и гибель/откат стадии", () => {
  let spare = true;
  const { sim, events } = make("romashka", { hooks: { spareDry: () => spare } });
  sim.thirstIn = 0.05;
  sim.update(0.1);
  assert.equal(sim.alive, true);
  assert.equal(sim.thirstIn, sim.thirstTotal); // прощённое засыхание сбрасывает таймер
  assert.equal(events.some((e) => e[0] === "died"), false);

  spare = false;
  sim.thirstIn = 0.05;
  sim.update(0.1);
  assert.equal(sim.alive, false);
  assert.deepEqual(events.filter((e) => e[0] === "died"), [["died", "thirst"]]);
  assert.equal(sim.readyProduct(), -1);

  // растение с degrade_to_vegetation возвращается на предыдущую стадию, а не гибнет
  const branch = make("red_branch_1");
  branch.sim.thirstIn = 0.05;
  branch.sim.update(0.1);
  assert.equal(branch.sim.alive, true);
  assert.equal(branch.sim.name, "red_branch_0");
  assert.deepEqual(branch.events.filter((e) => e[0] === "died"), [["died", "thirst"]]);
});

test("PlantSim: полив и рост по счётчику upgrade с сохранением плодов и harvested", () => {
  const { sim, events } = make("romashka");
  const def = rules.vegetations.romashka;
  sim.harvested = 3;
  sim.damage = 4;
  sim.products[0] = "p_romashka_1";
  sim.ripeFor[0] = 2;
  for (let i = 0; i < def.upgrade; i++) {
    sim.thirstIn = sim.thirstTotal / 4;
    assert.equal(sim.water(), true);
    if (i < def.upgrade - 1) assert.equal(sim.name, "romashka");
  }
  assert.equal(sim.name, "romashka_2");
  assert.deepEqual(events.filter((e) => e[0] === "grew"), [["grew"]]);
  assert.equal(sim.harvested, 3);
  assert.equal(sim.damage, 0);
  assert.equal(sim.pours, 0);
  assert.equal(sim.products[0], "p_romashka_1");
  assert.equal(sim.ripeFor[0], 2);
  // вне жажды полив не засчитывается
  sim.thirstIn = sim.thirstTotal;
  assert.equal(sim.water(), false);
});

test("PlantSim: появление плода, бонус сбора, сбор и очистка в конце дня", () => {
  const { sim, events } = make("romashka", { env: env({ random: () => 0.5 }) });
  sim.produceIn = 0;
  sim.update(0.01);
  assert.equal(sim.products[0], "p_romashka_1");
  assert.deepEqual(events.find((e) => e[0] === "appeared"), ["appeared", 0, "p_romashka_1"]);
  assert.equal(sim.readyProduct(), 0);
  sim.update(1.1);
  assert.deepEqual(events.at(-1), ["windowMissed", "gather"]);
  assert.equal(sim.takeProduct(0), true);
  assert.equal(sim.harvested, 1);
  assert.equal(sim.readyProduct(), -1);
  assert.equal(sim.takeProduct(0), false);

  sim.products[0] = "p_romashka_1";
  sim.clearProducts();
  assert.equal(sim.products[0], null);
  assert.equal(sim.produceIn, sim.produceTotal);
});

test("PlantSim: укусы вредителя убивают по maxLife, у растений с откатом стадии — деградация", () => {
  const { sim, events } = make("romashka", { env: env({ lifeMul: 2 }) });
  assert.equal(sim.bite(23.9), false);
  assert.equal(sim.bite(0.2), true);
  assert.equal(sim.alive, false);
  assert.deepEqual(events.filter((e) => e[0] === "died"), [["died", "eaten"]]);

  const branch = make("blue_branch_1");
  assert.equal(branch.sim.bite(1000), true);
  assert.equal(branch.sim.alive, true);
  assert.equal(branch.sim.name, "blue_branch_0");
});
