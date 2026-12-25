import assert from "node:assert/strict";
import { test } from "node:test";
import { importTs } from "../import-ts.mjs";

const { BugArriver, newArriverState, parseBugSpec, bugForDifficulty } = await importTs("./check-entry.ts");

test("разбор строки вредителя: приставка сложности, «!» и модификаторы", () => {
  assert.deepEqual(parseBugSpec("snail"), { name: "snail", mods: null, bang: false });
  assert.deepEqual(parseBugSpec("casual-snail!@1*2$3"), {
    name: "snail", bang: true, mods: { level: 1, life: 2, speed: 1, prizes: 3, attack: 1 },
  });
  // опечатка приставки оригинала hardocre- срезается до первого «-» так же
  assert.deepEqual(parseBugSpec("hardocre-etti@1*2$2"), {
    name: "etti", bang: false, mods: { level: 1, life: 2, speed: 1, prizes: 2, attack: 1 },
  });
  assert.deepEqual(parseBugSpec("boar#3+2"), { name: "boar", mods: null, bang: false }); // без @ модификаторы не действуют
  assert.deepEqual(parseBugSpec("frog@2*1.5#2$1+1.5!"), {
    name: "frog", bang: true, mods: { level: 2, life: 1.5, speed: 2, prizes: 1, attack: 1.5 },
  });
});

test("фильтр сложности: casual пропускает всё, кроме hardcore-", () => {
  assert.equal(bugForDifficulty("casual-snail", "casual"), true);
  assert.equal(bugForDifficulty("snail", "casual"), true);
  assert.equal(bugForDifficulty("hardcore-etti@1*2$2", "casual"), false);
  assert.equal(bugForDifficulty("hardocre-etti", "casual"), true); // опечатка не подпадает под точное hardcore-
  assert.equal(bugForDifficulty("hardcore-etti@1*2$2", "hardcore"), true);
});

test("BugArriver.pick: ключи волн, wave_loop и защита от ключа без волн", () => {
  const waves = { waves: [[], [], [], []], wave_keys: ["", "a", "", "b"], wave_loop: 1, wave_delays: [0, 0, 0, 0] };
  let s = newArriverState();
  assert.equal(BugArriver.pick(waves, s, ""), 0);
  assert.equal(s.next, 1);
  // ключ «a» ищет только свою волну (индекс 1), затем переходит дальше
  s = newArriverState();
  assert.equal(BugArriver.pick(waves, s, "a"), 1);
  assert.equal(s.next, 2);
  s.next = 2;
  assert.equal(BugArriver.pick(waves, s, "a"), 1); // 2→3→0→1 (за концом с непустым ключом — на 0)
  assert.equal(s.next, 2);
  // ключ «b» на индексе 3
  s = newArriverState();
  assert.equal(BugArriver.pick(waves, s, "b"), 3);
  assert.equal(s.next, 4);
  // волны без ключа
  s = newArriverState();
  const plain = { waves: [[], [], [], []], wave_keys: ["", "", "", ""], wave_loop: 1, wave_delays: [0, 0, 0, 0] };
  assert.equal(BugArriver.pick(plain, s, ""), 0);
  assert.equal(BugArriver.pick(plain, s, ""), 1);
  assert.equal(BugArriver.pick(plain, s, ""), 2);
  assert.equal(BugArriver.pick(plain, s, ""), 3);
  s.next = 4;
  assert.equal(BugArriver.pick(plain, s, ""), 1); // за последней — wave_loop
  // ключа нет в волнах — -1, без бесконечного цикла
  s = newArriverState();
  assert.equal(BugArriver.pick(waves, s, "missing"), -1);
  // пустые правила — волны нет
  assert.equal(BugArriver.pick({ waves: [], wave_keys: [], wave_loop: 0 }, newArriverState(), ""), -1);
});

test("BugArriver.tick: выдача вредителей по одному и пауза после группы", () => {
  const r = {
    waves: [[{ bugs: ["snail"], specs: [{ name: "snail", mode: "any", mods: "" }], delay: 2 }]],
    wave_delays: [0],
    wave_keys: [""],
    wave_loop: 0,
    bugs: { snail: {} },
  };
  const s = newArriverState();
  const arriver = new BugArriver(s);
  // первый кадр: пустое поле — берём волну (сразу группа, но вредитель ещё не вышел)
  assert.equal(arriver.tick(r, 1, true, 1, "", "casual"), null);
  assert.equal(s.groups.length, 1);
  assert.deepEqual(s.groups[0].bugs, ["snail"]);
  // следующий кадр — выдаёт вредителя
  assert.equal(arriver.tick(r, 1, true, 1, "", "casual"), "snail");
  assert.equal(s.groups[0].bugs.length, 0);
  // пока группа не пуста, ждём её паузу, затем сдвигаем
  assert.equal(arriver.tick(r, 1, true, 1, "", "casual"), null);
  assert.equal(arriver.tick(r, 1, true, 1, "", "casual"), null);
  assert.equal(s.groups.length, 0);
  // в поле ещё вредитель — следующую волну не берём
  assert.equal(arriver.tick(r, 1, false, 1, "", "casual"), null);
  assert.equal(s.groups.length, 0);
});
