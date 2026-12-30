import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { importTs } from "../import-ts.mjs";

const rules = JSON.parse(await readFile(new URL("../public/data/rules.json", import.meta.url), "utf8"));
const { Game, MemoryStore, QuestEngine, locationRules } = await importTs("./check-entry.ts");

/** Проходит квесты всех локаций без Pixi: диалоги, действия, дни и переходы; ресурсы для условий выдаёт бот. */
function runQuests(difficulty = "casual") {
  const g = new Game(rules, { store: new MemoryStore(), profile: "4" });
  g.difficulty = difficulty;
  const plants = new Map();
  const plantsAt = (n) => {
    let p = plants.get(n);
    if (!p) plants.set(n, (p = { normal: [], plain: {} }));
    return p;
  };
  const rulesAt = (n) => locationRules(rules, n);
  const countPlants = (name) => {
    const p = plantsAt(g.loc);
    return p.normal.filter((x) => x === name).length + Object.values(p.plain).filter((x) => x === name).length;
  };
  g.countPlants = countPlants;
  const plant = (name) => {
    const p = plantsAt(g.loc);
    const family = name.replace(/_\d+$/, "");
    const own = (rulesAt(g.loc).ridges ?? []).find((r) => r.plain && r.veg?.replace(/_\d+$/, "") === family);
    if (own) p.plain[own.veg] = name;
    else p.normal.push(name);
  };
  const hooks = {
    removeAllVegetations: () => (plantsAt(g.loc).normal = []),
    addVegetation: (name) => {
      if (!rules.vegetations[name]) return false;
      plant(name);
      return true;
    },
    removeVegetation: (name) => {
      const p = plantsAt(g.loc);
      p.normal = p.normal.filter((x) => x !== name);
      for (const k of Object.keys(p.plain)) if (p.plain[k] === name) delete p.plain[k];
    },
    marked: () => undefined,
    hasEmptyRidge: () => true,
    location: () => g.loc,
  };
  const makeEngine = (loc) => new QuestEngine(rulesAt(loc).quests, g, hooks);
  let engine = makeEngine(g.loc);
  const activeLocs = new Set();
  let interactions = 0;

  const grant = (item, raw) => {
    const need = Number(raw);
    if (!Number.isFinite(need) || need <= 0) return;
    if (item === "money" || item === "crystal") g.gold = Math.max(g.gold, need);
    else if (rules.products[item]) g.storage.set(item, Math.max(g.storage.get(item) ?? 0, need));
    else if (rules.vegetations[item]) {
      while (countPlants(item) < need) plant(item);
    } else g.items[item] = Math.max(g.items[item] ?? 0, need);
  };
  const grantConds = (conds) => {
    for (const c of conds ?? []) if (c.type === "have_items") grant(c.name, c.count);
  };
  const playNodes = (nodes, questName, sub) => {
    for (const node of nodes ?? []) {
      if (node.kind !== "question") continue;
      let chosen = null;
      for (const ans of node.answers ?? []) {
        grantConds(ans.active_if);
        if (engine.answerActive(ans, questName)) {
          chosen = ans;
          break;
        }
      }
      assert.ok(chosen, `нет доступного ответа в ${questName}/${sub}: ${node.text}`);
      playNodes(chosen.dialog, questName, sub);
      engine.run(chosen.actions, questName, sub);
    }
  };
  const signature = () => JSON.stringify({
    loc: g.loc, day: g.day, gold: g.gold, water: g.water, barrels: g.barrels, boxes: g.boxes, well: g.well, wellLevel: g.wellLevel,
    dayCur: g.dayCur, dayNext: g.dayNext, items: g.items, bugItems: g.bugItems, marks: g.marks, seeds: g.seeds,
    statues: g.statues, weapons: g.weapons, helper: g.helper, world: g.world, bouquets: g.bouquets,
    storage: Object.fromEntries(g.storage), questStates: g.questStates, farms: g.farms, trophies: g.trophies,
    plants: Object.fromEntries(plants),
  });

  const enabledLocs = () => {
    const out = new Set([1]);
    for (const map of [g.world.towns, g.world.farms]) {
      for (const [k, v] of Object.entries(map)) {
        const n = Number(k.replace("location_", ""));
        if (v && Number.isFinite(n)) out.add(n);
      }
    }
    return [...out].sort((a, b) => a - b);
  };
  const tryProgressAt = (loc) => {
    if (g.loc !== loc) {
      g.switchLocation(loc);
      engine = makeEngine(loc);
    }
    if (!rulesAt(loc).quests) return false;
    // сбор плода дерева-идола ставит метку mega_fruit в Farm.harvest (не в действиях квеста) — изображаем сбор
    if (loc === 5 && g.marks.includes("finish_quest") && !g.marks.includes("mega_fruit")) g.marks.push("mega_fruit");
    for (const q of Object.values(rulesAt(loc).quests)) grantConds(q.enable_condition);
    const before = signature();
    const holders = new Set();
    for (const q of Object.values(rulesAt(loc).quests)) for (const sq of Object.values(q.sub_quests)) if (sq.holder) holders.add(sq.holder);
    for (const holder of holders) {
      const list = engine.available(holder);
      for (const { quest, sub, data } of list) {
        const snapshot = signature();
        playNodes(data.dialog, quest, sub);
        engine.run(data.actions, quest, sub);
        interactions++;
        const to = engine.takeTravel();
        if (to && to !== g.loc) {
          g.switchLocation(to);
          engine = makeEngine(to);
          activeLocs.add(to);
          return true;
        }
        if (signature() !== snapshot) {
          activeLocs.add(loc);
          return true;
        }
      }
    }
    return signature() !== before;
  };

  let stallDays = 0;
  for (let guard = 0; guard < 50000 && g.day <= 500; guard++) {
    let progressed = false;
    const current = g.loc;
    const order = [current, ...enabledLocs().filter((n) => n !== current)];
    for (const loc of order) {
      if (tryProgressAt(loc)) {
        progressed = true;
        break;
      }
    }
    if (!progressed) {
      if (g.day >= 500) break;
      g.nextDay();
      if (++stallDays > 60) break;
    } else stallDays = 0;
  }
  activeLocs.add(g.loc);
  return { g, visited: activeLocs, interactions };
}

test("квестовая цепочка всех локаций проходится headless на обеих сложностях", () => {
  for (const difficulty of ["casual", "hardcore"]) {
    const { g, visited } = runQuests(difficulty);
    assert.deepEqual([...visited].sort(), [1, 2, 3, 4, 5], `${difficulty}: не все локации`);
    for (const mark of [
      "win", "found_parrot", "find_parrot", "george_egg", "george_food", "george_food_packed",
      "dragon_sick", "dragon_cured", "finish_quest", "mega_fruit",
    ]) assert.ok(g.hasMark(mark), `${difficulty}: нет метки ${mark} (день ${g.day}, локация ${g.loc})`);
    assert.equal(g.questStates[5]?.status?.final, "done", `${difficulty}: финал не завершён`);
    assert.equal(g.hasMark("toplivo"), false, `${difficulty}: временная метка toplivo должна сбрасываться`);
    assert.equal(g.hasMark("need_toplivo"), false, `${difficulty}: временная метка need_toplivo должна сбрасываться`);
  }
});

test("set_barrels доливает воду до вместимости новых бочек и не отнимает лишнюю (exe 0x483dcd)", () => {
  const g = new Game(rules, { store: new MemoryStore(), profile: "4" });
  const eng = new QuestEngine(rules.quests, g, {
    removeAllVegetations() {}, addVegetation() { return false; }, removeVegetation() {}, marked() {}, hasEmptyRidge() { return false; }, location: () => g.loc,
  });
  // одна бочка (8 л), в ней 3 л; set_barrels на 2 (8 + 8 = 16 л) доливает до 16
  g.barrels = 1;
  g.water = 3;
  eng.run([{ type: "set_barrels", count: "2" }], "test", "sub");
  assert.equal(g.barrels, 2);
  assert.equal(g.water, 16);
  // лишнюю воду (30 > 16) действие не урезает: цикл долива видит воду >= вместимости и не трогает её
  g.barrels = 1;
  g.water = 30;
  eng.run([{ type: "set_barrels", count: "2" }], "test", "sub");
  assert.equal(g.barrels, 2);
  assert.equal(g.water, 30);
});

test("журнал задания другой локации не остаётся висеть после выполнения", () => {
  const g = new Game(rules, { store: new MemoryStore(), profile: "4" });
  const hooks = {
    removeAllVegetations() {}, addVegetation() { return false; }, removeVegetation() {}, marked() {}, hasEmptyRidge() { return false; },
    location: () => g.loc,
  };
  // 1-я локация заводит запись квеста 4-й (dragon_egg → george1) через location="location_4"
  new QuestEngine(rules.quests, g, hooks).run([
    { type: "add_quest", person: "pirate_leader", quest_name: "george1", location: "location_4" },
    { type: "add_task", item: "talk", quest_name: "george1", location: "location_4" },
  ], "dragon_egg", "t1");
  assert.deepEqual(g.questStates[4]?.journal?.["location_4/george1"]?.tasks, [{ item: "talk" }]);
  assert.equal(g.questStates[1]?.journal?.["location_4/george1"], undefined);

  // задание выполняется в 4-й локации — запись должна исчезнуть
  g.switchLocation(4);
  new QuestEngine(rules.locations["4"].quests, g, hooks).run([{ type: "set_quest_status", status: "done" }], "george1", "t5");
  for (const st of Object.values(g.questStates)) assert.equal(st?.journal?.["location_4/george1"], undefined);
});
