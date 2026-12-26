import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { importTs } from "../import-ts.mjs";

const rules = JSON.parse(await readFile(new URL("../public/data/rules.json", import.meta.url), "utf8"));
const { validateRules } = await importTs("./src/schema.ts");

test("rules.json проходит проверку схемы и ссылок квестов", () => {
  assert.deepEqual(validateRules(rules), []);
});

test("валидатор ловит name вместо item и remove_quest в несуществующий квест", () => {
  const bad = structuredClone(rules);
  bad.locations["4"].quests.exams.sub_quests.c5b.actions.push({
    type: "add_task_count", count: "1", name: "romashka_3", quest_name: "exams",
  });
  bad.locations["5"].quests.legend.sub_quests.wait.dialog[0].answers[0].actions.push({
    type: "remove_quest", location: "location_5", quest_name: "toplivo",
  });
  const errors = validateRules(bad);
  assert.ok(errors.some((e) => e.includes("нет строкового атрибута item")), errors.join("\n"));
  assert.ok(errors.some((e) => e.includes("toplivo") && e.includes("не найден")), errors.join("\n"));
});

test("валидатор ловит неизвестный предмет, растение, метку и ключ волн", () => {
  const bad = structuredClone(rules);
  const quest = bad.locations["3"].quests.exams;
  quest.sub_quests.c3e.dialog[0].answers[0].active_if.push({ type: "have_items", name: "unknown_item", count: "1" });
  quest.sub_quests.c3b.actions.push({ type: "disable_buy_vegetation", name: "pineaple_1" });
  quest.enable_condition.push({ type: "have_mark", mark: "unknown_mark" });
  quest.sub_quests.c3b.actions.push({ type: "set_pests_key", key: "no_such_key" });
  quest.sub_quests.c3b.actions.push({ type: "set_mark", mark: "extra", extra: "x" });
  const errors = validateRules(bad);
  for (const part of ["unknown_item", "pineaple_1", "unknown_mark", "no_such_key", "лишний атрибут extra"]) {
    assert.ok(errors.some((e) => e.includes(part)), `нет ошибки про ${part}:\n${errors.join("\n")}`);
  }
});

test("валидатор ловит битые данные вне квестов", () => {
  const bad = structuredClone(rules);
  bad.vegetations.romashka.nodes = [[1]];
  bad.products.p_romashka_1.price = "2";
  bad.bugs.snail.anims.stand = { rows: "много", time: 1, loop: true };
  bad.waves.flat().flatMap((g) => g.specs)[0].name = "unknown_bug";
  bad.locations["2"].seeds.push("unknown_seed");
  bad.locations["2"].wave_delays = [];
  bad.texts.title = 5;
  bad.core_images = [1];
  bad.location_images["1"] = "x";
  bad.bouquet_random.entries[0].sizes = [1, 0.3];
  bad.texts.names.romashka = 5;
  bad.locations["2"].unknown_field = 1;
  delete bad.well.delay;
  const errors = validateRules(bad);
  for (const part of [
    "vegetations.romashka.nodes[0]", "products.p_romashka_1.price", "bugs.snail.anims.stand.rows",
    "unknown_bug", "unknown_seed", "locations.2.wave_delays", "texts.title", "core_images", "location_images.1",
    "bouquet_random.entries[0].sizes", "texts.names.romashka", "locations.2.unknown_field", "well.delay",
  ]) {
    assert.ok(errors.some((e) => e.includes(part)), `нет ошибки про ${part}:\n${errors.join("\n")}`);
  }
});
