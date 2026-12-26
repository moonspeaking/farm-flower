import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { importTs } from "../import-ts.mjs";

const rules = JSON.parse(await readFile(new URL("../public/data/rules.json", import.meta.url), "utf8"));
const { BugBrain } = await importTs("./src/bug-ai.ts");
const { HelperBrain, BOOST_TIME, BOOST_COOLDOWN } = await importTs("./src/helper-ai.ts");
const { PathGrid, CELL_W, CELL_H, footprintOf } = await importTs("./src/pathgrid.ts");

function target(overrides = {}) {
  const t = {
    damage: 0,
    killed: false,
    plant: { def: { can_attack: true } },
    place: { position: [200, 150], dimensions: [50, 30] },
    base() {
      return [225, 165];
    },
    bite(n) {
      this.damage += n;
      return this.killed;
    },
    ...overrides,
  };
  return t;
}

function moveUntilDone(brain, grid, x, y, speed = 1000, dt = 1) {
  let res;
  for (let i = 0; i < 100; i++) {
    res = brain.follow(x, y, speed, dt, grid);
    x = res.x;
    y = res.y;
    if (res.blocked || res.reached || (!brain.path.length && !res.moved)) break;
  }
  return { res, x, y };
}

test("BugBrain: выбор растения-цели, путь и прибытие к нему", () => {
  const grid = new PathGrid();
  const brain = new BugBrain();
  const plant = target();
  brain.chooseTarget(100, 100, [plant], grid, () => 0);
  assert.equal(brain.target, plant);
  assert.ok(brain.path.length > 0);
  assert.equal(brain.goal[0] % CELL_W, 0);
  assert.equal(brain.goal[1] % CELL_H, 0);

  const { res, x, y } = moveUntilDone(brain, grid, 100, 100);
  assert.equal(res.reached, true);
  assert.equal(brain.attacking, true);
  assert.deepEqual([x, y], brain.goal);
  assert.equal(brain.path.length, 0);
});

test("BugBrain: без цели блуждает, растения с can_attack=false игнорирует", () => {
  const grid = new PathGrid();
  const wander = new BugBrain();
  wander.chooseTarget(10, 10, [], grid, () => 0);
  assert.equal(wander.target, null);
  assert.ok(wander.path.length > 0);

  const guarded = target({ plant: { def: { can_attack: false } } });
  const brain = new BugBrain();
  brain.chooseTarget(10, 10, [guarded], grid, () => 0);
  assert.equal(brain.target, null);
  assert.ok(brain.path.length > 0);
});

test("BugBrain: перекрытый путь сбрасывает цель, частичный шаг двигает по пути", () => {
  const grid = new PathGrid();
  grid.add({ position: [5 * CELL_W, 5 * CELL_H], dimensions: [CELL_W, CELL_H] });
  const brain = new BugBrain();
  brain.target = target();
  brain.attacking = true;
  brain.path = [[5, 5]];
  const blocked = brain.follow(100, 100, 10, 1, grid);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.moved, false);
  assert.equal(brain.target, null);
  assert.equal(brain.attacking, false);
  assert.equal(brain.path.length, 0);

  const walker = new BugBrain();
  walker.path = [[2, 1], [3, 1]]; // (50;15), (75;15)
  const exact = walker.follow(40, 15, 10, 1, new PathGrid());
  assert.equal(exact.x, 50);
  assert.equal(exact.y, 15);
  assert.equal(exact.moved, true);
  assert.deepEqual([exact.dx, exact.dy], [0, 0]);

  const partial = walker.follow(35, 15, 10, 1, new PathGrid());
  assert.equal(partial.x, 45);
  assert.equal(partial.y, 15);
  assert.equal(partial.moved, true);
  assert.deepEqual([partial.dx, partial.dy], [5, 0]);
});

test("BugBrain: поедание растения, звук укуса по периоду и гибель цели", () => {
  const plant = target({
    base() {
      return [300, 100];
    },
  });
  const brain = new BugBrain();
  brain.target = plant;
  brain.attacking = true;
  const first = brain.eat(plant, 200, 0.5, 1, 2);
  assert.equal(first.headTo, 100);
  assert.equal(first.biteSound, false);
  assert.equal(first.killed, false);
  assert.ok(Math.abs(plant.damage - 1) < 1e-9);
  assert.equal(brain.attacking, true);

  const second = brain.eat(plant, 200, 0.5, 1, 2);
  assert.equal(second.biteSound, true);
  assert.ok(Math.abs(brain.eatTimer) < 1e-9);
  assert.ok(Math.abs(plant.damage - 2) < 1e-9);

  plant.killed = true;
  const third = brain.eat(plant, 200, 0.1, 1, 2);
  assert.equal(third.killed, true);
  assert.equal(third.headTo, 100);
  assert.equal(brain.target, null);
  assert.equal(brain.attacking, false);

  // совпадающая x: направление не нулевое, как в exe (|| 1)
  const same = target({
    base() {
      return [200, 100];
    },
  });
  const b2 = new BugBrain();
  assert.equal(b2.eat(same, 200, 0.1, 1, 1).headTo, 1);

  const gone = target({ plant: null });
  const b3 = new BugBrain();
  b3.target = gone;
  b3.attacking = true;
  b3.validateTarget();
  assert.equal(b3.target, null);
  assert.equal(b3.attacking, false);
});

// ---------------------------------------------------------------- Робин

function makeRidge({ base = [200, 100], thirsty = false, product = -1 } = {}) {
  return {
    base: () => base,
    _thirsty: thirsty,
    get thirsty() {
      return this._thirsty;
    },
    _product: product,
    readyProduct() {
      return this._product;
    },
    _collected: [],
    _watered: 0,
    collect(i, byPlayer) {
      this._collected.push([i, byPlayer]);
      if (this._product === i) this._product = -1;
    },
    water() {
      this._watered += 1;
    },
  };
}

function makeBug(x, y, dead = false) {
  return {
    x,
    y,
    dead,
    destroyed: false,
    hits: [],
    hit(n, byHelper, hold) {
      this.hits.push([n, byHelper, hold]);
    },
  };
}

function makeParams(overrides = {}) {
  return {
    def: rules.helper,
    difficulty: "hardcore",
    random: () => 0.01,
    skill: () => 0,
    speedBonus: () => 0,
    attackBonus: () => 0,
    ...overrides,
  };
}

function makeHooks() {
  const events = [];
  return {
    events,
    play: (anim, dx = 0, dy = 0) => events.push(["play", anim, dx, dy]),
    showIcon: (kind) => events.push(["icon", kind]),
  };
}

function makeWorld({ ridges = [], bugs = [], storageFree = true } = {}) {
  const grid = new PathGrid();
  const watered = [];
  return {
    grid: () => grid,
    water: (r) => {
      r.water?.();
      watered.push(r);
    },
    storageFree: () => storageFree,
    ridges,
    bugs,
    watered,
    _grid: grid,
  };
}

function startBrain(params, home = [100, 100]) {
  const brain = new HelperBrain(home, params);
  brain.startDay();
  brain.hungerIn = brain.hungerTotal = 1e6; // чтобы не улетел во время теста
  return brain;
}

test("HelperBrain: жажда, питьё, улёт и возвращение в начало дня", () => {
  const brain = new HelperBrain([100, 100], makeParams({ random: () => 0 }));
  assert.equal(brain.hungerTotal, Infinity);
  brain.startDay();
  assert.equal(brain.hungerTotal, Math.round(rules.helper.hunger_min));
  assert.equal(brain.hungerIn, brain.hungerTotal);
  assert.equal(brain.thirsty, false);
  assert.equal(brain.gone, false);
  brain.hungerIn = brain.hungerTotal / 2 - 0.1;
  assert.equal(brain.thirsty, true);
  assert.equal(brain.drink(), true);
  assert.equal(brain.thirsty, false);
  assert.equal(brain.drink(), false);

  const casual = new HelperBrain([100, 100], makeParams({ difficulty: "casual", random: () => 0 }));
  casual.startDay();
  assert.equal(casual.hungerTotal, Math.round(rules.helper.hunger_min) * 10);

  const hooks = makeHooks();
  const world = makeWorld();
  brain.hungerIn = 0.05;
  assert.equal(brain.update(0.1, world, hooks), true);
  assert.equal(brain.gone, true);
  assert.equal(brain.thirsty, false);
  assert.deepEqual(hooks.events.filter((e) => e[0] === "icon"), [["icon", null]]);
  assert.equal(brain.update(0.1, world, hooks), false);

  const rested = startBrain(makeParams());
  rested.rest();
  assert.deepEqual([rested.x, rested.y], [100, 100]);
});

test("HelperBrain: буст после нажатия, кулдаун и перенос между днями", () => {
  const brain = startBrain(makeParams({ random: () => 0 }));
  const world = makeWorld();
  const hooks = makeHooks();
  assert.equal(brain.boosted, true); // sinceBoost = 0 после старта
  assert.equal(brain.canBoost, false);
  brain.update(20, world, hooks);
  assert.equal(brain.canBoost, true);
  assert.equal(brain.boosted, false);
  brain.boost();
  assert.equal(brain.boosted, true);
  assert.equal(brain.canBoost, false);
  brain.hungerIn = brain.hungerTotal = 1e6;
  brain.update(BOOST_TIME + 0.1, world, hooks);
  assert.equal(brain.boosted, false);
  assert.equal(brain.canBoost, false);
  brain.update(BOOST_COOLDOWN - BOOST_TIME + 0.05, world, hooks);
  assert.equal(brain.canBoost, true);
  // начало дня не сбрасывает счётчик нажатий
  brain.hungerIn = brain.hungerTotal = 1e6;
  brain.startDay();
  assert.equal(brain.boosted, false);
  assert.equal(brain.canBoost, true);
});

test("HelperBrain: выбор задачи — порядок сбор/полив/атака, ближайший, шансы и склад", () => {
  const far = makeRidge({ base: [400, 100], product: 0 });
  const near = makeRidge({ base: [130, 100], product: 0 });
  const first = startBrain(makeParams({ random: () => 0.01 }));
  first.update(0.01, makeWorld({ ridges: [far, near], storageFree: true }), makeHooks());
  assert.equal(first.task?.kind, "product");
  assert.equal(first.task?.ridge, near); // ближайшая

  const pour = makeRidge({ base: [200, 100], thirsty: true });
  const both = startBrain(makeParams({ random: () => 0.01 }));
  both.update(0.01, makeWorld({ ridges: [pour, near], storageFree: true }), makeHooks());
  assert.equal(both.task?.kind, "product"); // сбор проверяется раньше полива

  const noFree = startBrain(makeParams({ random: () => 0.01 }));
  noFree.update(0.01, makeWorld({ ridges: [pour, near], storageFree: false }), makeHooks());
  assert.equal(noFree.task?.kind, "pour"); // без места на складе сбор не предлагается

  const onlyPour = startBrain(makeParams({ random: () => 0.01 }));
  onlyPour.update(0.01, makeWorld({ ridges: [pour] }), makeHooks());
  assert.equal(onlyPour.task?.kind, "pour");

  const bug = makeBug(200, 100);
  const onlyBug = startBrain(makeParams({ random: () => 0.01 }));
  onlyBug.update(0.01, makeWorld({ bugs: [bug] }), makeHooks());
  assert.equal(onlyBug.task?.kind, "attack");
  assert.equal(onlyBug.task?.bug, bug);

  // шанс ниже вероятности: дела не берутся, начинается прогулка
  const unlucky = startBrain(makeParams({ random: () => 0.5 }));
  unlucky.update(0.01, makeWorld({ ridges: [pour], bugs: [bug] }), makeHooks());
  assert.equal(unlucky.task?.kind, "walk");

  // уровень умения поднимает вероятность выше random
  const skilled = startBrain(makeParams({ random: () => 0.5, skill: (s) => (s === "helper_attack" ? 10 : 0) }));
  skilled.update(0.01, makeWorld({ bugs: [bug] }), makeHooks());
  assert.equal(skilled.task?.kind, "attack");

  // мёртвые вредители не выбираются
  const deadBug = makeBug(200, 100, true);
  const withDead = startBrain(makeParams({ random: () => 0.01 }));
  withDead.update(0.01, makeWorld({ bugs: [deadBug] }), makeHooks());
  assert.equal(withDead.task?.kind, "walk");
});

test("HelperBrain: Робин долетает до грядки, поливает и собирает плоды за один приход", () => {
  const ridge = makeRidge({ base: [200, 100], thirsty: true, product: 0 });
  const world = makeWorld({ ridges: [ridge] });
  const hooks = makeHooks();
  const brain = startBrain(makeParams({ random: () => 0.01 }));
  brain.update(0.01, world, hooks); // выбрал задачу и построил путь
  assert.equal(brain.task?.kind, "product");
  assert.ok(brain.path.length > 0);
  brain.update(10, world, hooks); // долетел (шаг 1000 px) и сделал оба дела
  assert.equal(world.watered.length, 1);
  assert.equal(world.watered[0], ridge);
  assert.deepEqual(ridge._collected, [[0, false]]);
  assert.equal(brain.task, null);
  assert.ok(hooks.events.some((e) => e[0] === "icon" && e[1] === "product"));

  const dry = makeRidge({ base: [200, 100], product: 0 });
  const w2 = makeWorld({ ridges: [dry] });
  const b2 = startBrain(makeParams({ random: () => 0.01 }));
  b2.update(0.01, w2, makeHooks());
  b2.update(10, w2, makeHooks());
  assert.equal(w2.watered.length, 0);
  assert.deepEqual(dry._collected, [[0, false]]);

  const thirstyOnly = makeRidge({ base: [200, 100], thirsty: true });
  const w3 = makeWorld({ ridges: [thirstyOnly] });
  const b3 = startBrain(makeParams({ random: () => 0.01 }));
  b3.update(0.01, w3, makeHooks());
  b3.update(10, w3, makeHooks());
  assert.equal(w3.watered.length, 1);
  assert.deepEqual(thirstyOnly._collected, []);

  // задача больше не нужна (растение перестало хотеть пить и плодов нет)
  const invalid = makeRidge({ base: [200, 100], thirsty: true });
  const w4 = makeWorld({ ridges: [invalid] });
  const b4 = startBrain(makeParams({ random: () => 0.01 }));
  b4.update(0.01, w4, makeHooks());
  invalid._thirsty = false;
  b4.update(0.01, w4, makeHooks());
  assert.equal(b4.task, null);
});

test("HelperBrain: атака на месте, кулдаун, буст и урон от умения", () => {
  const bug = makeBug(100, 100);
  const world = makeWorld({ bugs: [bug] });
  const hooks = makeHooks();
  const brain = startBrain(makeParams({ random: () => 0.01, attackBonus: () => 1 }));
  brain.update(0.01, world, hooks); // выбрал цель и путь
  assert.equal(brain.task?.kind, "attack");
  brain.update(0.01, world, hooks); // в пределах attack_range * 0.8
  assert.equal(bug.hits.length, 1);
  const boostedDamage = rules.helper.attack * 2 * (1 + 1);
  assert.deepEqual(bug.hits[0], [boostedDamage, true, rules.helper.attack_period + 0.1]);
  assert.ok(hooks.events.some((e) => e[0] === "icon" && e[1] === "attack"));
  assert.ok(hooks.events.some((e) => e[0] === "play" && e[1] === "stand"));

  brain.update(0.1, world, hooks);
  assert.equal(bug.hits.length, 1); // кулдаун
  brain.update(rules.helper.attack_period, world, hooks);
  assert.equal(bug.hits.length, 2);
  // буст кончился (прошло больше 5 с) — урон без удвоения
  brain.update(5, world, hooks);
  assert.equal(bug.hits[2][0], rules.helper.attack * (1 + 1));

  // мёртвый вредитель сбрасывает задачу
  bug.dead = true;
  brain.update(0.01, world, hooks);
  assert.equal(brain.task, null);
});

test("HelperBrain: полёт к далёкому вредителю по сетке, анимация move и footprint", () => {
  const bug = makeBug(400, 300);
  const world = makeWorld({ bugs: [bug] });
  const hooks = makeHooks();
  const brain = startBrain(makeParams({ random: () => 0.01 }));
  brain.update(0.01, world, hooks);
  assert.equal(brain.task?.kind, "attack");
  assert.ok(brain.path.length > 0);
  assert.deepEqual(brain.footprint(25), [brain.path[0][0], brain.path[0][1], 25]);

  const x0 = brain.x;
  const y0 = brain.y;
  brain.update(1, world, hooks);
  assert.ok(brain.x !== x0 || brain.y !== y0);
  assert.ok(hooks.events.some((e) => e[0] === "play" && e[1] === "move"));

  for (let i = 0; i < 20 && !bug.hits.length; i++) brain.update(1, world, hooks);
  assert.equal(bug.hits.length, 1);
  assert.equal(brain.task?.kind, "attack"); // цель жива, задача ещё активна
  // после сближения путь сброшен, footprint — клетка Робина
  const fp = brain.footprint(25);
  assert.equal(fp[0], Math.floor(brain.x / CELL_W));
  assert.equal(fp[1], Math.floor(brain.y / CELL_H));

  const fpNoBrain = footprintOf(100, 100, [], 25);
  assert.deepEqual(fpNoBrain, [4, 6, 25]);
});
