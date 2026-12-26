import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { importTs } from "../import-ts.mjs";

const rules = JSON.parse(await readFile(new URL("../public/data/rules.json", import.meta.url), "utf8"));
const { StatueModel } = await importTs("./src/statue-model.ts");
const { layoutPeople } = await importTs("./src/town-layout.ts");

const level = rules.statues.owl.levels[0];

test("StatueModel: покой → активность → покой, нажатие в активности и таймеры совы/остальных", () => {
  const seq = [0, 0, 0, 0]; // rand(a,b) при random=0 → a
  const owl = new StatueModel(true, () => seq.shift() ?? 0);
  owl.setLevel(level);
  assert.equal(owl.state, "stand");
  assert.equal(owl.active, false);
  assert.equal(owl.tap(), false); // в покое не нажимается
  owl.update(level.stand[0] - 0.1);
  assert.equal(owl.state, "stand");
  owl.update(0.2); // покой кончился → активность на min_active
  assert.equal(owl.state, "active");
  assert.equal(owl.active, true);
  owl.update(level.active[0] / 2); // половина активности прошла
  seq.length = 0;
  seq.push(0, 0, 0); // следующий rand для возврата в покой не нужен до toStand
  assert.equal(owl.tap(), true);
  assert.equal(owl.state, "action");
  assert.equal(owl.leftAtTap, (level.active[0] / 2) / level.active[0]);
  // сова ждёт конца анимации action_time
  owl.update(level.action_time + 0.01);
  assert.equal(owl.state, "stand");
  assert.equal(owl.tap(), false);

  // у остальных статуй покой наступает на следующем кадре после нажатия
  const other = new StatueModel(false, () => 0);
  other.setLevel(level);
  other.update(level.stand[0] + 0.01);
  assert.equal(other.state, "active");
  assert.equal(other.tap(), true);
  other.update(0.01);
  assert.equal(other.state, "stand");

  // без уровня модель ничего не делает
  const empty = new StatueModel(false, () => 0);
  empty.setLevel(null);
  assert.equal(empty.level, null);
  assert.equal(empty.tap(), false);
  assert.equal(empty.update(100), "stand");
});

test("layoutPeople: раздвигает стоящих рядом и прижимает ряд к экрану", () => {
  // без наложений x не меняются
  assert.deepEqual(layoutPeople([
    { x: 100, width: 50 },
    { x: 300, width: 50 },
  ]), [100, 300]);
  // двое в одной точке — второй сдвигается на 0.75 ширины первого
  assert.deepEqual(layoutPeople([
    { x: 100, width: 40 },
    { x: 100, width: 40 },
  ]), [100, 130]);
  // выход за правый край: ряд сдвигается влево, сохраняя порядок и зазор
  const right = layoutPeople([
    { x: 750, width: 100 },
    { x: 760, width: 100 },
  ]);
  assert.deepEqual(right, [625, 700]);
  // у левого края не уходит в минус
  const left = layoutPeople([
    { x: -50, width: 100 },
    { x: -40, width: 100 },
  ]);
  assert.ok(left.every((x) => x >= 0));
  assert.ok(left[1] >= left[0] + 75);
  // порядок в исходном массиве сохраняется (сортировка внутри)
  assert.deepEqual(layoutPeople([
    { x: 300, width: 50 },
    { x: 100, width: 50 },
  ]), [300, 100]);
  // пустой список
  assert.deepEqual(layoutPeople([]), []);
});
