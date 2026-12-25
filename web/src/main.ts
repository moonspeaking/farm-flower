// «Ферма Айрис» (Magic Farm 1) на PixiJS: загрузка ресурсов, меню и запуск игровой сессии.
import { Application, Container, Graphics } from "pixi.js";
import { audio } from "./audio";
import { installCursors } from "./cursors";
import { offerInstall } from "./install";
import { cacheRemainingLocations, watchUpdates } from "./update";
import { currentProfile, profiles } from "./profiles";
import { newUserDialog, selectUserScreen } from "./users";
import { loadParticles } from "./particles";
import { Menu } from "./menu";
import { loadRules } from "./rules";
import { Game } from "./state";
import { loadFonts } from "./popfont";
import { creditsScreen } from "./credits";
import { aboutScreen, highscoresScreen, optionsScreen, trophyRoomScreen } from "./screens";
import { hasImages, loadImages, W, H } from "./ui";
import { createOverlays } from "./overlays";
import { createViewport, setupPageHints } from "./viewport";
import { WorldSession } from "./world-session";

async function main() {
  const app = new Application();
  await app.init({ background: 0x0f1a08, resizeTo: window, antialias: true, autoDensity: true, resolution: devicePixelRatio });
  // оригинал под CrossOver на Mac выводит пиксели без профиля, и macOS растягивает sRGB-картинки на гамут Display P3 —
  // трава становится почти чисто зелёной. Повторяем этот вид: те же значения пикселей браузер трактует как P3
  // (на экранах без P3 ничего не меняется)
  const gl = (app.renderer as { gl?: WebGL2RenderingContext }).gl;
  if (gl && "drawingBufferColorSpace" in gl) gl.drawingBufferColorSpace = "display-p3";
  document.getElementById("game")!.appendChild(app.canvas);

  // профиль лежит в localStorage: просим браузер не вычищать его при нехватке места
  void navigator.storage?.persist?.().catch(() => undefined);
  installCursors(app);
  const rules = await loadRules();
  // экран загрузки из index.html: картинки — основная часть (≈ 70 %), звуки ≈ 20 %, шрифты и частицы — остаток
  const loader = (window as unknown as { __loader?: { set(p: number): void; done(): void } }).__loader;
  const part = { img: 0, snd: 0, rest: 0 };
  const report = () => loader?.set(0.7 * part.img + 0.2 * part.snd + 0.1 * part.rest);
  await Promise.all([
    loadImages(rules.core_images, (f) => ((part.img = f), report())),
    loadFonts().then(() => ((part.rest += 0.5), report())),
    loadParticles().then(() => ((part.rest += 0.5), report())),
    audio.load(rules.audio, (f) => ((part.snd = f), report())),
  ]);
  // на телефонах звук включается только жестом «отпустил палец» / click — слушаем все события, пока контекст не запустится
  for (const type of ["pointerdown", "pointerup", "touchend", "click", "keydown"]) window.addEventListener(type, () => audio.unlock(), { passive: true });
  document.addEventListener("visibilitychange", () => {
    audio.setVisible(!document.hidden);
    if (!document.hidden) audio.unlock();
  });
  window.addEventListener("pagehide", () => audio.setVisible(false));
  audio.playMusic("menu"); // музыка меню — сразу при открытии; если браузер не разрешил, начнётся с первого касания
  document.title = rules.texts.title;
  loader?.done();
  offerInstall();
  cacheRemainingLocations();
  setupPageHints();

  // экран оригинала 800×600 вписывается в окно с полями (телефон в альбомной ориентации)
  const world = new Container();
  app.stage.addChild(world);
  let onMainMenu = true;
  const viewport = createViewport(app, world, () => onMainMenu);
  const frame = new Graphics().rect(0, 0, W, H).fill(0xffffff);
  world.addChild(frame);
  world.mask = frame;
  const session = new WorldSession(world, frame, rules, (isMenu) => {
    if (onMainMenu === isMenu) return;
    onMainMenu = isMenu;
    viewport.fit();
  });

  const levelsOf = (g: Game) => Object.fromEntries(Object.entries(g.trophies).map(([k, v]) => [k, v.level]));
  const menu = new Menu(rules, {
    options: () => optionsScreen(world, rules, () => undefined),
    highscores: () => highscoresScreen(world, rules, () => undefined),
    trophies: () => {
      const saved = Game.fromSave(rules);
      void trophyRoomScreen(world, rules, saved ? levelsOf(saved) : {}, () => undefined);
    },
    about: () => void aboutScreen(world, rules),
    credits: () => void creditsScreen(world, rules, () => undefined),
    play: (fresh, difficulty, slot) => session.start(fresh, difficulty, slot),
    userName: () => currentProfile()?.name ?? null,
    changeUser: () => selectUserScreen(world, rules, () => menu.refreshUser()),
  });
  session.attachMenu(menu);
  session.showMenu();

  const overlays = createOverlays({
    world, rules, menu,
    currentGame: () => session.currentGame(),
    curFarm: () => session.curFarm(),
    curTown: () => session.curTown(),
    showMenu: () => session.showMenu(),
    start: (fresh, difficulty, slot) => session.start(fresh, difficulty, slot),
  });
  session.setMenuHandler((f) => overlays.openMenu(f));
  watchUpdates({ idle: () => !session.currentGame(), beforeReload: () => session.curFarm()?.persist() });

  // как в оригинале: без игрока сначала спрашиваем имя (старое сохранение достанется этому игроку)
  if (!currentProfile()) {
    if (profiles().length) selectUserScreen(world, rules, () => menu.refreshUser());
    else void newUserDialog(world, rules, false).then(() => menu.refreshUser());
  }
  if (import.meta.env.DEV) Object.assign(window, {
    __game: {
      app,
      get farm() { return session.curFarm(); },
      get town() { return session.curTown(); },
      get game() { return session.currentGame(); },
      get map() { return session.map; },
      enter: (n: number, scene: "farm" | "town") => {
        const g = session.currentGame();
        if (g) void session.enter(g, n, scene);
      },
      menu,
      has: (names: string[]) => hasImages(names),
    },
  });

  window.addEventListener("keydown", (e) => overlays.handleKey(e));
  document.addEventListener("visibilitychange", () => overlays.persistIfHidden());

  // ?speed=10 ускоряет игровые таймеры (для отладки)
  const speed = Number(new URLSearchParams(location.search).get("speed")) || 1;
  app.ticker.add((t) => {
    const dt = Math.min(t.deltaMS, 100) / 1000;
    session.tick(dt, speed, overlays.blocked());
  });
}

main().catch((e) => {
  (window as unknown as { __loader?: { fail(t: string): void } }).__loader?.fail(`Ошибка: ${e}`);
  console.error(e);
});
