import { expect, test, type Page } from "@playwright/test";

const PROFILE = JSON.stringify({ users: [{ id: "4", name: "Айрис" }], current: "4" });

async function boot(page: Page) {
  await page.addInitScript((profile) => {
    localStorage.setItem("iris-flower-profiles", profile);
    localStorage.setItem("iris-flower-options", JSON.stringify({ music: 0, sound: 0, warnings: false, wide: false }));
  }, PROFILE);
  await page.goto("/?speed=1");
  await waitReady(page);
}

async function waitReady(page: Page) {
  await page.waitForFunction(
    () => Boolean((window as unknown as { __game?: { menu?: unknown } }).__game?.menu) &&
      document.getElementById("loading")?.style.display === "none",
    null,
    { timeout: 20_000 },
  );
}

test("меню, окно опций и запуск фермы работают без ошибок", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await boot(page);
  await expect(page.locator("#game canvas")).toBeVisible();
  const before = await page.evaluate(() => (window as unknown as { __game: { app: { stage: { children: { children: unknown[] }[] } } } }).__game.app.stage.children[0].children.length);
  // клик по пункту главного меню «Опции» (XML 106;273, рамка 250×40 → центр 231;293)
  await page.mouse.click(231, 293);
  await page.waitForFunction(
    (n) => (window as unknown as { __game: { app: { stage: { children: { children: unknown[] }[] } } } }).__game.app.stage.children[0].children.length > n,
    before,
    { timeout: 5000 },
  );
  const after = await page.evaluate(() => {
    const children = (window as unknown as { __game: { app: { stage: { children: { children: { visible: boolean }[] }[] } } } }).__game.app.stage.children[0].children;
    return { count: children.length, lastVisible: children[children.length - 1].visible };
  });
  expect(after.count).toBeGreaterThan(before);
  expect(after.lastVisible).toBe(true);

  await page.reload();
  await waitReady(page);
  // новая игра: сессия строит ферму и город, карта мира создаётся
  await page.evaluate(() => (window as unknown as { __game: { menu: { events: { play(fresh: boolean, difficulty: string): void } } } }).__game.menu.events.play(true, "casual"));
  await page.waitForFunction(() => Boolean((window as unknown as { __game?: { game?: unknown } }).__game?.game), null, { timeout: 20_000 });
  const state = await page.evaluate(() => {
    const w = window as unknown as {
      __game: {
        game: { loc: number; day: number; base: { tutorial_steps: Record<string, unknown> } };
        farm: { ridges: unknown[] } | null;
        town: unknown;
        map: unknown;
      };
    };
    return {
      loc: w.__game.game.loc, day: w.__game.game.day, ridges: w.__game.farm?.ridges.length ?? -1,
      town: Boolean(w.__game.town), map: Boolean(w.__game.map), tutorialSteps: Object.keys(w.__game.game.base.tutorial_steps).length,
    };
  });
  expect(state).toMatchObject({ loc: 1, day: 1, town: true, map: true, tutorialSteps: 34 });
  expect(state.ridges).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("титры открываются кнопкой version и закрываются по Esc без ошибок", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await boot(page);
  const worldChildren = () => (window as unknown as { __game: { app: { stage: { children: { children: unknown[] }[] } } } }).__game.app.stage.children[0].children.length;
  const before = await page.evaluate(worldChildren);
  // кнопка version главного меню (25; 570), 38×25 → центр 44;582
  await page.mouse.click(44, 582);
  await page.waitForFunction((n) => (window as unknown as { __game: { app: { stage: { children: { children: unknown[] }[] } } } }).__game.app.stage.children[0].children.length > n, before, { timeout: 5000 });
  // первые строки появляются сразу, следующие раз в секунду: ждём пару тиков и анимацию жука
  await page.waitForTimeout(2200);
  await page.keyboard.press("Escape");
  await page.waitForFunction((n) => (window as unknown as { __game: { app: { stage: { children: { children: unknown[] }[] } } } }).__game.app.stage.children[0].children.length === n, before, { timeout: 5000 });
  expect(errors).toEqual([]);
});
