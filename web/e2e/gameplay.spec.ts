// biome-ignore-all lint/style/noNonNullAssertion: e2e-тесты обращаются к объектам игры, созданным в boot
import { expect, test, type Page } from "@playwright/test";
import type { GameDevApi } from "../src/dev-api";

const PROFILE = JSON.stringify({ users: [{ id: "4", name: "Айрис" }], current: "4" });
const OPTIONS = JSON.stringify({ music: 0, sound: 0, warnings: false, dayStats: false, sparkles: false, wide: false });

type DevWin = Window & { __game: GameDevApi };

async function boot(page: Page, speed = 1, opts: { toFarm?: boolean } = {}) {
  await page.addInitScript(({ profile, options }) => {
    localStorage.setItem("iris-flower-profiles", profile);
    localStorage.setItem("iris-flower-options", options);
  }, { profile: PROFILE, options: OPTIONS });
  await page.goto(`/?speed=${speed}`);
  await page.waitForFunction(() => {
    const w = window as unknown as { __game?: { menu?: unknown } };
    return Boolean(w.__game?.menu) && document.getElementById("loading")?.style.display === "none";
  }, null, { timeout: 25_000 });
  await page.evaluate(() => (window as unknown as DevWin).__game.menu.events.play(true, "casual"));
  await page.waitForFunction(() => {
    const w = window as unknown as { __game?: { game?: unknown; farm?: unknown } };
    return Boolean(w.__game?.game && w.__game?.farm);
  }, null, { timeout: 20_000 });
  if (opts.toFarm !== false) {
    await page.evaluate(() => (window as unknown as DevWin).__game.enter(1, "farm"));
    await page.waitForFunction(() => (window as unknown as DevWin).__game.farm?.visible === true, null, { timeout: 10_000 });
  }
  // экран загрузки после старта новой игры и загрузки картинок локации ещё плавно досчитывает проценты
  await page.waitForFunction(() => document.getElementById("loading")?.style.display === "none", null, { timeout: 15_000 });
  await page.waitForTimeout(100);
  // убрать подсказки, чтобы они не перехватывали клики
  await page.evaluate(() => (window as unknown as DevWin).__game.dismissTutorial?.());
}

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  return errors;
}

test("день на ферме: начать день, полить, собрать цветок и закончить день", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  await boot(page, 4);

  const initial = await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    const r = w.farm!.ridges[0];
    return { mode: w.dev.farmMode(), plant: r.plant?.name ?? null, water: w.game!.water, day: w.game!.day };
  });
  expect(initial).toMatchObject({ mode: "shop", plant: "romashka", day: 1 });

  // круглая кнопка «Начать День»: центр (585; −11), видна нижняя половина
  await page.mouse.click(585, 45);
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.farmMode() === "day", null, { timeout: 5_000 });

  // ждём, когда растение захочет пить, и поливаем кликом по грядке
  await page.waitForFunction(() => {
    const r = (window as unknown as DevWin).__game.farm!.ridges[0];
    return !!r.plant && r.thirsty;
  }, null, { timeout: 10_000 });
  const beforeWater = await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    const r = w.farm!.ridges[0];
    return { x: r.base()[0], y: r.base()[1], water: w.game!.water, exp: w.game!.exp };
  });
  await page.mouse.click(beforeWater.x, beforeWater.y);
  await page.waitForFunction((water) => (window as unknown as DevWin).__game.game!.water === water - 1, beforeWater.water, { timeout: 5_000 });

  // ждём созревший плод и собираем его кликом
  await page.waitForFunction(() => {
    const r = (window as unknown as DevWin).__game.farm!.ridges[0];
    return !!r.plant && r.plant.products.some((p) => p !== null);
  }, null, { timeout: 10_000 });
  const product = await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    const p = w.dev.productPoint(0);
    return {
      x: p!.x,
      y: p!.y,
      name: p!.name,
      stored: [...w.game!.storage.values()].reduce((a, b) => a + b, 0),
      exp: w.game!.exp,
    };
  });
  await page.mouse.click(product.x, product.y);
  await page.waitForFunction((stored) => {
    const g = (window as unknown as DevWin).__game.game!;
    return [...g.storage.values()].reduce((a, b) => a + b, 0) > stored;
  }, product.stored, { timeout: 5_000 });
  const afterHarvest = await page.evaluate((name) => {
    const g = (window as unknown as DevWin).__game.game!;
    return { count: g.storage.get(name!) ?? 0, exp: g.exp };
  }, product.name);
  expect(afterHarvest.count).toBeGreaterThanOrEqual(1);
  expect(afterHarvest.exp).toBeGreaterThan(beforeWater.exp);

  // ждём конец дня (кнопка «Закончить День» в (450; 296)) и нажимаем её
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.isDayEndPromptOpen(), null, { timeout: 12_000 });
  await page.mouse.click(450, 296);
  await page.waitForFunction(() => {
    const w = (window as unknown as DevWin).__game;
    return w.game!.day === 2 && w.dev.farmMode() === "shop";
  }, null, { timeout: 5_000 });
  expect(errors).toEqual([]);
});

test("магазин: покупка воды через окно, заполнение бочек и покупка растения на грядку", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  await boot(page);

  const start = await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    return { water: g.water, max: g.waterMax, gold: g.gold, price: g.waterPrice };
  });
  expect(start.water).toBeLessThan(start.max);

  // «Купить Воду» — средняя кнопка на (451; 62)
  await page.mouse.click(451, 62);
  await page.waitForFunction(() => {
    const f = (window as unknown as DevWin).__game.farm;
    return !!f && f.ui.children.some((c) => c.label === "modal");
  }, null, { timeout: 5000 });
  const beforeBuy = await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    return { water: g.water, gold: g.gold, price: g.waterPrice };
  });
  // «Купить литр воды» в окне покупки воды: (430; 300)
  await page.mouse.click(430, 300);
  await page.waitForFunction((water) => {
    const w = (window as unknown as DevWin).__game;
    return w.game!.water === water + 1 && !w.farm!.ui.children.some((c) => c.label === "modal");
  }, beforeBuy.water, { timeout: 5000 });
  const afterOne = await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    return { water: g.water, gold: g.gold };
  });
  expect(afterOne.water).toBe(beforeBuy.water + 1);
  expect(afterOne.gold).toBe(beforeBuy.gold - beforeBuy.price);

  // вторая бочка и пустые бочки: «Заполнить Все» наливает до максимума и закрывает окно
  await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    w.game!.barrels = 2;
    w.game!.water = 0;
    w.game!.gold = 1000;
    w.farm!.refresh();
    w.dismissTutorial?.();
  });
  await page.waitForTimeout(150);
  await page.mouse.click(451, 62);
  await page.waitForFunction(() => {
    const f = (window as unknown as DevWin).__game.farm;
    return !!f && f.ui.children.some((c) => c.label === "modal");
  }, null, { timeout: 5000 });
  await page.waitForTimeout(80);
  const beforeFill = await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    return { gold: g.gold, max: g.waterMax, price: g.waterPrice };
  });
  expect(beforeFill.max).toBeGreaterThan(8);
  // «Заполнить Все» в окне покупки воды: (430; 334)
  await page.mouse.click(430, 334);
  await page.waitForFunction((max) => {
    const w = (window as unknown as DevWin).__game;
    return w.game!.water === max && !w.farm!.ui.children.some((c) => c.label === "modal");
  }, beforeFill.max, { timeout: 5000 });
  const afterFill = await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    return { water: g.water, gold: g.gold };
  });
  expect(afterFill.water).toBe(beforeFill.max);
  expect(afterFill.gold).toBe(beforeFill.gold - beforeFill.max * beforeFill.price);

  // покупка растения: кнопка «Посадить растение» над первой пустой грядкой
  await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    w.game!.gold = 1000;
    w.farm!.refresh();
    w.dismissTutorial?.();
  });
  await page.waitForTimeout(150);
  const ridge = await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    const r = w.farm!.ridges.find((x) => !x.plant && !x.place?.plain) ?? w.farm!.ridges[1];
    return { x: r.x + r.anchorPoint[0], y: r.y + r.anchorPoint[1] - 30, empty: !r.plant };
  });
  expect(ridge.empty).toBe(true);
  await page.mouse.click(ridge.x, ridge.y);
  await page.waitForFunction(() => {
    const f = (window as unknown as DevWin).__game.farm;
    return !!f && f.ui.children.some((c) => c.label === "modal");
  }, null, { timeout: 5000 });
  await page.waitForTimeout(80);
  // в окне выбора растения один доступный цветок — кнопка покупки по центру (400; 301)
  await page.mouse.click(400, 301);
  await page.waitForFunction(() => {
    const w = (window as unknown as DevWin).__game;
    return w.farm!.ridges.some((r) => r.plant?.name === "romashka" && r !== w.farm!.ridges[0]);
  }, null, { timeout: 5000 });
  const afterSeed = await page.evaluate(() => (window as unknown as DevWin).__game.game!.gold);
  expect(afterSeed).toBe(980);
  await page.evaluate(() => (window as unknown as DevWin).__game.dismissTutorial?.());
  expect(errors).toEqual([]);
});

test("вредители и Робин: волна, атака помощника и удар игрока", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  await boot(page, 3);

  const helperStart = await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    w.game!.helper = true;
    w.game!.skills.helper_attack = 5; // шанс атаки > 1 и сильный урон
    w.farm!.refresh();
    const h = w.dev.helper();
    return h ? [h.x, h.y] : null;
  });
  expect(helperStart).toEqual([255, 285]);
  await page.waitForTimeout(120);
  await page.mouse.click(585, 45); // «Начать День»
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.farmMode() === "day", null, { timeout: 5000 });

  // вместо долгой первой волны сразу ставим в очередь одного вредителя
  await page.evaluate(() => (window as unknown as DevWin).__game.dev.queueBugGroup(["ladybird"]));
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.bugs().length > 0, null, { timeout: 8000 });
  const spawned = await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    const b = w.dev.bugs()[0];
    return { kind: b.kind, life: b.life, helper: w.dev.helper() !== null, exp: w.game!.exp };
  });
  expect(spawned.kind).toBe("ladybird");
  expect(spawned.helper).toBe(true);

  // Робин сам догоняет и убивает вредителя
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.bugs().some((b) => b.dead), null, { timeout: 10_000 });
  const afterHelper = await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    const h = w.dev.helper();
    return {
      exp: w.game!.exp,
      kills: { ...w.game!.kills },
      helperPos: h && !h.gone ? [Math.round(h.x), Math.round(h.y)] : null,
    };
  });
  expect(afterHelper.exp).toBeGreaterThan(spawned.exp);
  expect(afterHelper.kills.ladybird).toBeGreaterThanOrEqual(1);
  expect(afterHelper.helperPos).not.toEqual(helperStart);

  // убираем Робина, чтобы он не мешал ручной проверке удара; ждём исчезновения первого вредителя
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.bugs().length === 0, null, { timeout: 5000 });
  await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    w.game!.helper = false;
    w.farm!.refresh();
    w.dev.queueBugGroup(["ladybird"]);
  });
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.bugs().some((b) => !b.dead), null, { timeout: 8000 });
  const target = await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    const bug = w.dev.bugs().find((b) => !b.dead)!;
    w.dev.parkBug(bug.index, 400, 320);
    return { index: bug.index, x: 400, y: 310 };
  });
  await page.waitForTimeout(120); // дать кадру применить позицию
  for (let i = 0; i < 6; i++) {
    await page.mouse.click(target.x, target.y);
    await page.waitForTimeout(60);
    if (await page.evaluate((index) => (window as unknown as DevWin).__game.dev.isBugDead(index), target.index)) break;
  }
  const afterPlayer = await page.evaluate((index) => {
    const w = (window as unknown as DevWin).__game;
    return { dead: w.dev.isBugDead(index), kills: { ...w.game!.kills } };
  }, target.index);
  expect(afterPlayer.dead).toBe(true);
  expect(afterPlayer.kills.ladybird).toBeGreaterThanOrEqual(2);
  await page.evaluate(() => (window as unknown as DevWin).__game.dismissTutorial?.());
  expect(errors).toEqual([]);
});

test("цветочный магазин: продажа по одному, автосборка букета и возврат на ферму", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  await boot(page);

  const setup = await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    const g = w.game!;
    g.storage = new Map([["p_romashka_1", 25]]);
    g.autoSold = 80; // уровень автосборки 1
    w.farm!.refresh();
    w.dismissTutorial?.();
    return { gold: g.gold, storage: g.storage.get("p_romashka_1") };
  });
  await page.waitForTimeout(150);
  // «Продать Цветы» — средняя кнопка (597; 116)
  await page.mouse.click(597, 116);
  await page.waitForFunction(() => {
    const w = (window as unknown as DevWin).__game;
    return w.dev.bouquetsOpen() && w.game!.bouquets.orders.length === 4;
  }, null, { timeout: 5000 });
  await page.waitForTimeout(100);
  await page.evaluate(() => (window as unknown as DevWin).__game.dismissTutorial?.()); // подсказки экрана букетов
  await page.waitForTimeout(100);

  const orderInfo = await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    const o = w.game!.bouquets.orders[0];
    return {
      items: [...o.items], size: o.items.length, placed: [...o.placed],
      clickable: w.dev.bouquetClickPoints(0).length,
    };
  });
  expect(orderInfo.size).toBeGreaterThanOrEqual(3);
  expect(orderInfo.items.every((p) => p === "p_romashka_1")).toBe(true);
  expect(orderInfo.clickable).toBeGreaterThan(0);

  // кликаем по каждому свободному месту первого букета: автосборка 1 переносит нужный цветок.
  // Спрайты соседних мест перекрываются прямоугольными областями нажатия, поэтому ищем точку,
  // которая по hitTest Pixi действительно попадает в нужный гость.
  for (let i = 0; i < orderInfo.size; i++) {
    const pos = await page.evaluate(() => (window as unknown as DevWin).__game.dev.bouquetClickPoints(0)[0] ?? null);
    expect(pos).not.toBeNull();
    await page.mouse.click(pos!.x, pos!.y);
    await page.waitForTimeout(80);
  }
  await page.waitForFunction(() => (window as unknown as DevWin).__game.game!.bouquets.done === 1, null, { timeout: 5000 });
  const afterOrder = await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    return { gold: g.gold, done: g.bouquets.done, autoSold: g.autoSold, storage: g.storage.get("p_romashka_1") ?? 0 };
  });
  expect(afterOrder.done).toBe(1);
  expect(afterOrder.autoSold).toBe(80 + orderInfo.size);
  expect(afterOrder.storage).toBe(25 - orderInfo.size);
  expect(afterOrder.gold).toBeGreaterThan(setup.gold);

  // продажа одного цветка: кнопка «Один» у первого вида (175; 205)
  const beforeOne = await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    return { gold: g.gold, n: g.storage.get("p_romashka_1") ?? 0 };
  });
  await page.mouse.click(175, 205);
  await page.waitForFunction((n) => (window as unknown as DevWin).__game.game!.storage.get("p_romashka_1") === n - 1, beforeOne.n, { timeout: 5000 });
  const afterOne = await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    return { gold: g.gold };
  });
  expect(afterOne.gold).toBeGreaterThan(beforeOne.gold);

  // «Назад» (455; 542) закрывает экран
  await page.mouse.click(455, 542);
  await page.waitForFunction(() => !(window as unknown as DevWin).__game.dev.bouquetsOpen(), null, { timeout: 5000 });
  expect(errors).toEqual([]);
});

test("сохранение и загрузка через меню игры: слот, подтверждение и восстановление состояния", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  await boot(page);

  // состояние, которое должно попасть в слот 1
  await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    g.day = 3;
    g.gold = 777;
  });

  // Esc открывает меню игры; «Сохранить» (398; 277)
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  await page.mouse.click(398, 277);
  await page.waitForTimeout(150);
  // слот 1 в экране сохранения (398; 183)
  await page.mouse.click(398, 183);
  await page.waitForFunction(() => {
    const raw = localStorage.getItem("iris-flower-save-v4:4:slot1");
    return !!raw && JSON.parse(raw).day === 3 && JSON.parse(raw).gold === 777;
  }, null, { timeout: 5000 });
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("iris-flower-save-v4:4:slot1")!));
  expect(saved.version).toBe(4);
  expect(saved.gold).toBe(777);
  expect(saved.day).toBe(3);

  // «Назад» в слотах (402; 466), затем «Вернуться» в меню игры (394; 200)
  await page.mouse.click(402, 466);
  await page.waitForTimeout(120);
  await page.mouse.click(394, 200);
  await page.waitForTimeout(120);

  // меняем текущее состояние и загружаем слот 1 через меню
  await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    g.day = 99;
    g.gold = 1;
  });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  // «Загрузить» в меню игры (397; 319)
  await page.mouse.click(397, 319);
  await page.waitForTimeout(150);
  // слот 1 в экране загрузки (398; 202)
  await page.mouse.click(398, 202);
  await page.waitForTimeout(150);
  // подтверждение «Ваша текущая игра будет потеряна»: «Да» (225; 389)
  await page.mouse.click(225, 389);
  await page.waitForFunction(() => {
    const w = window as unknown as DevWin;
    const g = w.__game.game;
    return !!g && g.day === 3 && g.gold === 777 && w.__game.farm?.visible === true;
  }, null, { timeout: 10_000 });
  await page.waitForFunction(() => document.getElementById("loading")?.style.display === "none", null, { timeout: 10_000 });
  const loaded = await page.evaluate(() => {
    const w = window as unknown as DevWin;
    return { day: w.__game.game!.day, gold: w.__game.game!.gold, mode: w.__game.dev.farmMode() };
  });
  expect(loaded).toEqual({ day: 3, gold: 777, mode: "shop" });
  expect(errors).toEqual([]);
});

test("карта мира: открытие карты из города и переход во вторую локацию (город и ферма)", async ({ page }) => {
  test.setTimeout(90_000);
  const errors = trackErrors(page);
  await boot(page, 1, { toFarm: false }); // новая игра начинается в городе
  await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    w.game!.world.towns.location_2 = true;
    w.game!.world.farms.location_2 = true;
    w.game!.marks.push("comix_2"); // не показывать комикс входа в локацию
  });
  await page.waitForTimeout(120);
  // «На Карту» в городе: круглая кнопка (296; 44)
  await page.mouse.click(296, 44);
  await page.waitForFunction(() => (window as unknown as DevWin).__game.map?.visible === true, null, { timeout: 5000 });
  await page.waitForTimeout(100);
  await page.evaluate(() => (window as unknown as DevWin).__game.dismissTutorial?.()); // подсказка карты
  await page.waitForTimeout(100);
  // город 2: центр области town_2 (178+72; 422+51) ≈ (250; 473)
  await page.mouse.click(250, 473);
  await page.waitForFunction(() => {
    const w = window as unknown as DevWin;
    return w.__game.game?.loc === 2 && w.__game.town?.visible === true;
  }, null, { timeout: 15_000 });
  await page.waitForFunction(() => document.getElementById("loading")?.style.display === "none", null, { timeout: 15_000 });
  const townState = await page.evaluate(() => {
    const w = window as unknown as DevWin;
    return { loc: w.__game.game!.loc, townVisible: w.__game.town!.visible, farmVisible: w.__game.farm!.visible };
  });
  expect(townState).toEqual({ loc: 2, townVisible: true, farmVisible: false });

  // снова на карту из города 2 и на ферму 2: центр farm_2 (110+44; 506+34) ≈ (155; 540)
  await page.evaluate(() => (window as unknown as DevWin).__game.dismissTutorial?.());
  await page.waitForTimeout(100);
  await page.mouse.click(296, 44);
  await page.waitForFunction(() => (window as unknown as DevWin).__game.map?.visible === true, null, { timeout: 5000 });
  await page.waitForTimeout(100);
  await page.evaluate(() => (window as unknown as DevWin).__game.dismissTutorial?.());
  await page.waitForTimeout(100);
  await page.mouse.click(155, 540);
  await page.waitForFunction(() => {
    const w = window as unknown as DevWin;
    return w.__game.game?.loc === 2 && w.__game.farm?.visible === true;
  }, null, { timeout: 10_000 });
  await page.waitForTimeout(150);
  const farmState = await page.evaluate(() => {
    const w = window as unknown as DevWin;
    return { loc: w.__game.game!.loc, farmVisible: w.__game.farm!.visible, townVisible: w.__game.town?.visible ?? false };
  });
  expect(farmState).toEqual({ loc: 2, farmVisible: true, townVisible: false });
  expect(errors).toEqual([]);
});

test("диалог с персонажем в городе: разговор, журнал заданий и смена подзадания", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  await boot(page, 1, { toFarm: false }); // новая игра начинается в городе

  const person = await page.evaluate(() => (window as unknown as DevWin).__game.dev.townPersonPoint("old_servant"));
  expect(person).not.toBeNull();
  await page.mouse.click(person!.x, person!.y);
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.townOverlayOpen(), null, { timeout: 5000 });
  await page.waitForTimeout(80);

  // в диалоге old_servant 7 реплик: 6 нажатий «далее» (616; 392), затем «OK» (619; 396)
  for (let i = 0; i < 6; i++) {
    await page.mouse.click(616, 392);
    await page.waitForTimeout(60);
  }
  await page.mouse.click(619, 396);
  await page.waitForFunction(() => {
    const w = window as unknown as DevWin;
    const g = w.__game.game;
    return !!g && w.__game.dev.townOverlayOpen() === false && !!g.questStates[1]?.journal?.["location_1/old_servant"];
  }, null, { timeout: 5000 });
  const state = await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    return {
      enabled: g.questStates[1].enabled.old_servant,
      journal: g.questStates[1].journal["location_1/old_servant"],
    };
  });
  expect(state.enabled).toEqual(["wait_money"]);
  expect(state.journal).toMatchObject({
    person: "old_servant",
    location: "location_1",
    quest: "old_servant",
    tasks: [{ item: "money", count: 50 }],
  });
  expect(errors).toEqual([]);
});

test("файл сохранения: скачивание из меню и импорт через «Из файла» в слот", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  await boot(page);

  await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    g.day = 5;
    g.gold = 900;
  });
  // Esc → «Сохранить» → «Скачать файл» (402; 429)
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  await page.mouse.click(398, 277);
  await page.waitForTimeout(150);
  const [download] = await Promise.all([page.waitForEvent("download"), page.mouse.click(402, 429)]);
  expect(download.suggestedFilename()).toBe("farm-flower-day-5.json");
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const fileText = Buffer.concat(chunks).toString("utf8");
  const fileData = JSON.parse(fileText);
  expect(fileData.version).toBe(4);
  expect(fileData.day).toBe(5);
  expect(fileData.gold).toBe(900);

  // закрываем экран слотов и меню, меняем состояние
  await page.mouse.click(402, 466);
  await page.waitForTimeout(120);
  await page.mouse.click(394, 200);
  await page.waitForTimeout(120);
  await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    g.day = 99;
    g.gold = 1;
  });

  // Esc → «Загрузить» → «Из файла»: выбираем скачанный файл
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  await page.mouse.click(397, 319);
  await page.waitForTimeout(150);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.mouse.click(402, 429)]);
  await chooser.setFiles({ name: "farm-flower-day-5.json", mimeType: "application/json", buffer: Buffer.from(fileText) });
  await page.waitForTimeout(300);
  // импортированная игра сохраняется в слот 1 (раскладка экрана сохранения: (398; 183))
  await page.mouse.click(398, 183);
  await page.waitForFunction(() => {
    const raw = localStorage.getItem("iris-flower-save-v4:4:slot1");
    return !!raw && JSON.parse(raw).day === 5 && JSON.parse(raw).gold === 900;
  }, null, { timeout: 5000 });

  // после импорта экран возвращается к загрузке: слот 1 (398; 202), подтверждение (225; 389)
  await page.waitForTimeout(120);
  await page.mouse.click(398, 202);
  await page.waitForTimeout(120);
  await page.mouse.click(225, 389);
  await page.waitForFunction(() => {
    const w = window as unknown as DevWin;
    const g = w.__game.game;
    return !!g && g.day === 5 && g.gold === 900 && w.__game.farm?.visible === true;
  }, null, { timeout: 10_000 });
  await page.waitForFunction(() => document.getElementById("loading")?.style.display === "none", null, { timeout: 10_000 });
  expect(errors).toEqual([]);
});

test("автосборка букетов 2-го уровня заполняет весь заказ одним нажатием", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  await boot(page);

  const setup = await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    const g = w.game!;
    g.storage = new Map([["p_romashka_1", 25]]);
    g.autoSold = 180; // пороги 80 + 100 → уровень 2
    w.farm!.refresh();
    w.dismissTutorial();
    return { gold: g.gold };
  });
  await page.waitForTimeout(150);
  await page.mouse.click(597, 116); // «Продать Цветы»
  await page.waitForFunction(() => {
    const w = window as unknown as DevWin;
    return w.__game.dev.bouquetsOpen() && w.__game.game!.bouquets.orders.length === 4;
  }, null, { timeout: 5000 });
  await page.waitForTimeout(100);
  await page.evaluate(() => (window as unknown as DevWin).__game.dismissTutorial());
  await page.waitForTimeout(100);

  const order = await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    return { size: g.bouquets.orders[0].items.length, items: [...g.bouquets.orders[0].items] };
  });
  expect(order.size).toBeGreaterThanOrEqual(3);
  expect(order.items.every((p) => p === "p_romashka_1")).toBe(true);

  const point = await page.evaluate(() => (window as unknown as DevWin).__game.dev.bouquetClickPoints(0)[0] ?? null);
  expect(point).not.toBeNull();
  await page.mouse.click(point!.x, point!.y); // одно нажатие на свободное место
  await page.waitForFunction(() => (window as unknown as DevWin).__game.game!.bouquets.done === 1, null, { timeout: 5000 });
  const after = await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    return { gold: g.gold, autoSold: g.autoSold, storage: g.storage.get("p_romashka_1") ?? 0, done: g.bouquets.done };
  });
  expect(after.done).toBe(1);
  expect(after.autoSold).toBe(180 + order.size);
  expect(after.storage).toBe(25 - order.size);
  expect(after.gold).toBeGreaterThan(setup.gold);
  expect(errors).toEqual([]);
});

test("пауза, журнал заданий и окно умений открываются и закрываются", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  await boot(page);

  // Пробел — пауза, повторный Пробел — продолжить
  await page.keyboard.press("Space");
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.overlaysBlocked() === true, null, { timeout: 5000 });
  await page.keyboard.press("Space");
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.overlaysBlocked() === false, null, { timeout: 5000 });

  // значок свитка на панели (88; 66) открывает журнал заданий; «OK» (402; 448) закрывает
  await page.mouse.click(88, 66);
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.farmPaused() === true, null, { timeout: 5000 });
  await page.waitForTimeout(80);
  await page.mouse.click(402, 448);
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.farmPaused() === false, null, { timeout: 5000 });

  // окно умений по полоске опыта (64; 106): даём опыт до 2-го уровня
  await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    w.game!.exp = 100;
    w.farm!.refresh();
    w.dismissTutorial();
  });
  await page.waitForTimeout(120);
  await page.mouse.click(64, 106);
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.farmPaused() === true, null, { timeout: 5000 });
  await page.waitForTimeout(80);
  await page.mouse.click(760, 580); // мимо окна — затемнение закрывает его
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.farmPaused() === false, null, { timeout: 5000 });

  // Esc открывает меню игры; «Задания» в меню (395; 354) открывают журнал, «OK» закрывает
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.overlaysBlocked() === true, null, { timeout: 5000 });
  await page.waitForTimeout(120);
  await page.mouse.click(395, 354);
  await page.waitForTimeout(120);
  await page.mouse.click(402, 448);
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.overlaysBlocked() === false, null, { timeout: 5000 });
  expect(errors).toEqual([]);
});

test("ручное перетаскивание цветка из корзины в букет", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  await boot(page);
  await page.evaluate(() => {
    const w = (window as unknown as DevWin).__game;
    w.game!.storage = new Map([["p_romashka_1", 5]]);
    w.game!.autoSold = 0; // автосборка выключена — тащим мышью
    w.farm!.refresh();
    w.dismissTutorial();
  });
  await page.waitForTimeout(150);
  await page.mouse.click(597, 116); // «Продать Цветы»
  await page.waitForFunction(() => {
    const w = window as unknown as DevWin;
    return w.__game.dev.bouquetsOpen() && w.__game.game!.bouquets.orders.length === 4;
  }, null, { timeout: 5000 });
  await page.waitForTimeout(100);
  await page.evaluate(() => (window as unknown as DevWin).__game.dismissTutorial());
  await page.waitForTimeout(100);

  const points = await page.evaluate(() => {
    const dev = (window as unknown as DevWin).__game.dev;
    return { from: dev.bouquetLoosePoint("p_romashka_1"), to: dev.bouquetGhostPoint(0, 0) };
  });
  expect(points.from).not.toBeNull();
  expect(points.to).not.toBeNull();
  await page.mouse.move(points.from!.x, points.from!.y);
  await page.mouse.down();
  await page.mouse.move(points.to!.x, points.to!.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(() => {
    const g = (window as unknown as DevWin).__game.game!;
    return g.bouquets.orders[0]?.placed[0] === "p_romashka_1";
  }, null, { timeout: 5000 });
  const after = await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    return { placed: [...g.bouquets.orders[0].placed], storage: g.storage.get("p_romashka_1") ?? 0, done: g.bouquets.done };
  });
  expect(after.placed[0]).toBe("p_romashka_1");
  expect(after.storage).toBe(4);
  expect(after.done).toBe(0);
  expect(errors).toEqual([]);
});

test("перезапись занятого слота спрашивает подтверждение", async ({ page }) => {
  test.setTimeout(60_000);
  const errors = trackErrors(page);
  await boot(page);
  await page.evaluate(() => {
    (window as unknown as DevWin).__game.game!.gold = 111;
  });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  await page.mouse.click(398, 277); // «Сохранить» в меню игры
  await page.waitForTimeout(150);
  await page.mouse.click(398, 183); // слот 1 (пустой)
  await page.waitForFunction(() => {
    const raw = localStorage.getItem("iris-flower-save-v4:4:slot1");
    return !!raw && JSON.parse(raw).gold === 111;
  }, null, { timeout: 5000 });

  await page.evaluate(() => {
    (window as unknown as DevWin).__game.game!.gold = 222;
  });
  await page.mouse.click(398, 183); // слот 1 снова — подтверждение перезаписи
  await page.waitForTimeout(150);
  await page.mouse.click(615, 396); // «Нет»
  await page.waitForTimeout(150);
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("iris-flower-save-v4:4:slot1")!).gold);
  expect(kept).toBe(111);

  await page.mouse.click(398, 183);
  await page.waitForTimeout(150);
  await page.mouse.click(225, 389); // «Да»
  await page.waitForFunction(() => {
    const raw = localStorage.getItem("iris-flower-save-v4:4:slot1");
    return !!raw && JSON.parse(raw).gold === 222;
  }, null, { timeout: 5000 });
  expect(errors).toEqual([]);
});

test("локации 3–5 открываются по карте мира, ферма 5-й локации строится", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  await boot(page, 1, { toFarm: false });
  await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    for (const n of [2, 3, 4, 5]) {
      g.world.towns[`location_${n}`] = true;
      g.world.farms[`location_${n}`] = true;
      g.marks.push(`comix_${n}`); // без комиксов входа
    }
  });
  // центры областей городов 3–5 на карте мира
  const towns: Record<number, [number, number]> = { 3: [456, 314], 4: [758, 369], 5: [719, 83] };
  for (const n of [3, 4, 5]) {
    await page.waitForTimeout(100);
    await page.mouse.click(296, 44); // «На Карту» из города
    await page.waitForFunction(() => (window as unknown as DevWin).__game.map?.visible === true, null, { timeout: 5000 });
    await page.waitForTimeout(100);
    await page.evaluate(() => (window as unknown as DevWin).__game.dismissTutorial());
    await page.waitForTimeout(80);
    await page.mouse.click(towns[n][0], towns[n][1]);
    await page.waitForFunction((loc) => {
      const w = window as unknown as DevWin;
      return w.__game.game?.loc === loc && w.__game.town?.visible === true;
    }, n, { timeout: 20_000 });
    await page.waitForFunction(() => document.getElementById("loading")?.style.display === "none", null, { timeout: 15_000 });
    const state = await page.evaluate(() => {
      const w = window as unknown as DevWin;
      return { loc: w.__game.game!.loc, townVisible: w.__game.town!.visible, farmVisible: w.__game.farm!.visible };
    });
    expect(state).toEqual({ loc: n, townVisible: true, farmVisible: false });
  }
  // из города 5-й локации — на ферму 5 (центр области farm_5 ≈ (553; 51))
  await page.waitForTimeout(100);
  await page.mouse.click(296, 44);
  await page.waitForFunction(() => (window as unknown as DevWin).__game.map?.visible === true, null, { timeout: 5000 });
  await page.waitForTimeout(100);
  await page.evaluate(() => (window as unknown as DevWin).__game.dismissTutorial());
  await page.waitForTimeout(80);
  await page.mouse.click(553, 51);
  await page.waitForFunction(() => {
    const w = window as unknown as DevWin;
    return w.__game.game?.loc === 5 && w.__game.farm?.visible === true;
  }, null, { timeout: 15_000 });
  await page.waitForTimeout(150);
  const farm5 = await page.evaluate(() => {
    const w = window as unknown as DevWin;
    return {
      loc: w.__game.game!.loc,
      farmVisible: w.__game.farm!.visible,
      ridges: w.__game.farm!.ridges.length,
      mode: w.__game.dev.farmMode(),
    };
  });
  expect(farm5).toMatchObject({ loc: 5, farmVisible: true, mode: "shop" });
  expect(farm5.ridges).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("финал: диалог в 5-й локации, награда game_win, комикс и метки победы", async ({ page }) => {
  test.setTimeout(90_000);
  const errors = trackErrors(page);
  await boot(page, 1, { toFarm: false });

  await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    g.world.towns.location_5 = true;
    g.world.farms.location_5 = true;
    g.marks.push("comix_5", "mega_fruit");
    g.switchLocation(5);
    // состояние перед финальным разговором: доступна только часть final/talk капитана
    g.questStates[5] = { enabled: { final: ["talk"] }, status: {}, delays: {} };
  });
  // на карту и в город 5 (центр области town_5 ≈ (719; 83))
  await page.waitForTimeout(100);
  await page.mouse.click(296, 44);
  await page.waitForFunction(() => (window as unknown as DevWin).__game.map?.visible === true, null, { timeout: 5000 });
  await page.waitForTimeout(100);
  await page.evaluate(() => (window as unknown as DevWin).__game.dismissTutorial());
  await page.waitForTimeout(80);
  await page.mouse.click(719, 83);
  await page.waitForFunction(() => {
    const w = window as unknown as DevWin;
    return w.__game.game?.loc === 5 && w.__game.town?.visible === true;
  }, null, { timeout: 20_000 });
  await page.waitForFunction(() => document.getElementById("loading")?.style.display === "none", null, { timeout: 15_000 });
  await page.waitForTimeout(120);

  const captain = await page.evaluate(() => (window as unknown as DevWin).__game.dev.townPersonPoint("pirate_leader"));
  expect(captain).not.toBeNull();
  await page.mouse.click(captain!.x, captain!.y);
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.townOverlayOpen(), null, { timeout: 5000 });
  await page.waitForTimeout(100);

  // разговор с капитаном: 5 реплик — 4× «далее» (616; 392), затем OK (619; 396)
  for (let i = 0; i < 4; i++) {
    await page.mouse.click(616, 392);
    await page.waitForTimeout(60);
  }
  await page.mouse.click(619, 396);
  await page.waitForTimeout(220);

  // вопрос героя о желании: верхний ответ «Братья Вест снова были вместе» (390; 320)
  await page.mouse.click(390, 320);
  await page.waitForTimeout(180);
  // ответная реплика капитана: одна реплика — OK
  await page.mouse.click(619, 396);
  await page.waitForTimeout(220);
  // talk1 героя: одна реплика — OK
  await page.mouse.click(619, 396);
  await page.waitForTimeout(220);
  // финальная речь: 9 реплик — 8× «далее», затем OK
  for (let i = 0; i < 8; i++) {
    await page.mouse.click(616, 392);
    await page.waitForTimeout(60);
  }
  await page.mouse.click(619, 396);

  // награда game_win: окно награды с OK (619; 395)
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.trophyAwardOpen(), null, { timeout: 8000 });
  await page.waitForTimeout(80);
  const winState = await page.evaluate(() => {
    const g = (window as unknown as DevWin).__game.game!;
    return {
      win: g.marks.includes("win"),
      v1: g.marks.includes("win_var_1"),
      trophy: Boolean(g.trophies.game_win),
      status: g.questStates[5].status.final,
    };
  });
  expect(winState).toMatchObject({ win: true, v1: true, trophy: true, status: "done" });
  await page.mouse.click(619, 395);

  // комикс концовки win_var_1: «Продолжить» (714; 580)
  await page.waitForFunction(() => (window as unknown as DevWin).__game.dev.comicOpen(), null, { timeout: 8000 });
  await page.waitForTimeout(100);
  const marks = await page.evaluate(() => [...(window as unknown as DevWin).__game.game!.marks]);
  expect(marks).toContain("win_var_1_comics");
  await page.mouse.click(714, 580);
  await page.waitForFunction(() => !(window as unknown as DevWin).__game.dev.comicOpen(), null, { timeout: 5000 });
  expect(errors).toEqual([]);
});
