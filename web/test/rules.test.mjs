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
