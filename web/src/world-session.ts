// Игровая сессия: сцены локаций (ферма ⇄ город ⇄ карта), комиксы, загрузка локаций и переходы.
import { Container } from "pixi.js";
import { audio } from "./audio";
import { loaderBridge, setDevGlobal } from "./bridge";
import { Farm } from "./farm";
import type { Menu } from "./menu";
import { clearSave, fromSave, newGame, type GameContext } from "./game-context";
import { profiles } from "./profiles";
import { QuestEngine } from "./quests";
import { locationRules, type Rules } from "./rules";
import { comicsScreen, recordScore, trophyAwardPopup } from "./screens";
import type { Difficulty, Game } from "./state";
import { Town } from "./town";
import { Tutorial } from "./tutorial";
import { dialog, hasImages, loadImages, unloadImages } from "./ui";
import { WorldMap } from "./worldmap";

export class WorldSession {
  game: Game | null = null;
  private readonly farms: Record<number, Farm> = {};
  private readonly towns: Record<number, Town> = {};
  private worldMap: WorldMap | null = null;
  /** Подсказки города и карты рисуются поверх всего экрана, отдельно от подсказок фермы. */
  private worldTut: Tutorial | null = null;
  private menu: Menu | null = null;
  private onMenu: ((f: Farm) => void) | null = null;
  /** Есть ли у города выгруженной локации ещё квесты (карта показывает значок только у городов с квестами). */
  private readonly questsLeft: Record<number, boolean> = {};
  private readonly comicOverlay = new Container();
  private closeComic: (() => void) | null = null;
  private presentationQueue: Promise<void> = Promise.resolve();
  private entering = false;

  constructor(
    private readonly world: Container,
    private readonly frame: Container,
    private readonly rules: Rules,
    private readonly ctx: GameContext,
    private readonly onMainMenuChange: (isMenu: boolean) => void,
  ) {
    this.world.addChild(this.comicOverlay);
    setDevGlobal("__comics", (key: string) => this.playComic(key)); // отладка: показать комикс
    setDevGlobal("__closeComic", () => this.closeComic?.()); // отладка: закрыть висящий комикс
  }

  attachMenu(menu: Menu) {
    this.menu = menu;
    this.world.addChild(menu);
  }

  setMenuHandler(fn: (f: Farm) => void) {
    this.onMenu = fn;
  }

  currentGame() {
    return this.game;
  }

  curFarm() {
    return this.game ? (this.farms[this.game.loc] ?? null) : null;
  }

  curTown() {
    return this.game ? (this.towns[this.game.loc] ?? null) : null;
  }

  get map() {
    return this.worldMap;
  }

  showMenu() {
    if (this.menu) this.show(this.menu);
  }

  /** Убрать текущие подсказки (отладка/e2e): мира и всех ферм. */
  dismissTutorial() {
    this.worldTut?.dismiss();
    for (const f of Object.values(this.farms)) f.dismissTutorial();
  }

  private show(scene: Container) {
    // подсказки не переходят с экрана на экран
    this.worldTut?.dismiss();
    for (const f of Object.values(this.farms)) f.dismissTutorial();
    // смена сцены закрывает висящий комикс (иначе его обещание не завершится и новые комиксы не появятся)
    this.closeComic?.();
    this.closeComic = null;
    this.comicOverlay.removeChildren().forEach((c) => c.destroy({ children: true }));
    for (const c of this.world.children) if (c !== this.frame && c !== this.worldTut && c !== this.comicOverlay) c.visible = c === scene;
    this.onMainMenuChange(scene === this.menu);
  }

  /** Картинки локации n попадают в память при входе, даже если service worker уже скачал их в фоне. */
  private async ensureLocation(n: number) {
    const names = this.rules.location_images[String(n)] ?? [];
    if (hasImages(names)) return;
    const screen = loaderBridge();
    screen?.show?.();
    try {
      await loadImages(names, (f) => screen?.set?.(f));
    } finally {
      screen?.done?.();
    }
  }

  private showLocationError() {
    return dialog(this.world, {
      body: "Не удалось загрузить локацию. Проверьте подключение к интернету и попробуйте снова.",
      buttons: [{ text: this.rules.texts.buttons.ok || "OK", value: "ok" }],
    });
  }

  /**
   * Ушли в локацию n: ферма, город и картинки остальных локаций выгружаются из памяти.
   * Состояние ферм уже сохранено в игре (persist при уходе), при возвращении всё строится заново, а картинки подгружаются с экраном загрузки.
   */
  private dropOthers(n: number) {
    const keep = new Set([...this.rules.core_images, ...(this.rules.location_images[String(n)] ?? [])]);
    for (const k of Object.keys(this.towns).map(Number).filter((k) => k !== n)) {
      this.questsLeft[k] = this.towns[k].hasQuests();
      this.towns[k].destroy({ children: true });
      delete this.towns[k];
    }
    for (const k of Object.keys(this.farms).map(Number).filter((k) => k !== n)) {
      this.farms[k].destroy({ children: true });
      delete this.farms[k];
    }
    const drop = Object.values(this.rules.location_images).flat().filter((name) => !keep.has(name));
    void unloadImages(drop);
  }

  /** Создаёт ферму, движок квестов и город локации n (игра уже переключена на неё). */
  private build(g: Game, n: number) {
    if (this.farms[n]) return;
    const tut = this.worldTut;
    if (!tut) throw new Error("Подсказки мира ещё не созданы");
    const lr = locationRules(this.rules, n);
    const farm = this.createFarm(lr, g, n);
    const quests = this.createQuestEngine(lr, g, n, farm);
    const town = this.createTown(lr, g, quests, farm, tut);
    this.farms[n] = farm;
    this.towns[n] = town;
    setDevGlobal("__farm", farm); // отладка в браузере
    setDevGlobal("__town", town); // отладка в браузере
    this.world.addChild(farm, town);
  }

  private createFarm(lr: Rules, g: Game, n: number): Farm {
    const farm: Farm = new Farm(lr, g, {
      toTown: () => {
        const town = this.towns[n];
        if (!town) return;
        town.refresh();
        this.show(town);
        town.entered();
      },
      toMenu: () => this.onMenu?.(farm),
      dayEnded: () => recordScore(this.rules, profiles().find((p) => p.id === g.profile)?.name ?? "Айрис", g.day, g.gold, false, g.difficulty),
    });
    return farm;
  }

  private createQuestEngine(lr: Rules, g: Game, n: number, farm: Farm): QuestEngine {
    return new QuestEngine(lr.quests, g, {
      removeAllVegetations: () => farm.removeAllPlants(),
      marked: (m) => this.onQuestMark(g, m),
      hasEmptyRidge: () => farm.hasEmptyRidge(),
      addVegetation: (v) => farm.addVegetation(v),
      removeVegetation: (v) => farm.removeVegetation(v),
      location: () => n,
    });
  }

  /**
   * Комикс концовки (exe 0x5226b0): при метке win_var_N вместе с win — ставится метка win_var_N_comics
   * (0x44c2c0) и показывается комикс win_var_N_comics (0x516ef0); проверка идёт при постановке любой
   * из меток, поэтому комикс ждёт обе — то есть появляется после финального диалога, а не выбора.
   */
  private onQuestMark(g: Game, m: string) {
    const winComic = (v: "win_var_1" | "win_var_2") => {
      if (g.marks.includes(v) && g.marks.includes("win") && !g.marks.includes(`${v}_comics`)) {
        g.marks.push(`${v}_comics`);
        void this.playComic(v);
      }
    };
    if (m === "win") g.trophyBook.award("game_win", 1);
    if (m === "win_var_1" || m === "win_var_2" || m === "win") {
      winComic("win_var_1");
      winComic("win_var_2");
    }
    if (m === "win") {
      void this.presentationQueue.then(() => this.worldTut?.show("game_fin", 400, 300));
    }
  }

  private createTown(lr: Rules, g: Game, quests: QuestEngine, farm: Farm, tut: Tutorial): Town {
    return new Town(lr, g, quests, {
      toFarm: () => {
        this.show(farm);
        farm.refresh();
      },
      travel: (to) => void this.enter(g, to, "town"),
      toMap: () => {
        const map = this.worldMap;
        if (!map) return;
        this.show(map);
        map.opened();
      },
      saved: () => farm.persist(),
      menu: () => farm.openMenu(),
    }, tut);
  }

  /** Комиксы показываются по очереди, в отдельном слое поверх сцен. */
  private playComic(key: string) {
    this.closeComic?.(); // если предыдущий комикс ещё висит, закрываем его — иначе очередь встанет
    const shown = this.presentationQueue.then(async () => {
      this.world.setChildIndex(this.comicOverlay, this.world.children.length - 1);
      try {
        await comicsScreen(this.comicOverlay, this.rules, key, (close) => { this.closeComic = close; });
        return true;
      } catch (error) {
        console.warn(`Не удалось загрузить комикс ${key}`, error);
        return false;
      } finally {
        this.closeComic = null;
      }
    });
    this.presentationQueue = shown.then(() => undefined);
    return shown;
  }

  /** Переход в локацию n: ферма текущей сохраняется, состояние игры переключается. */
  async enter(g: Game, n: number, scene: "farm" | "town") {
    if (this.entering) return;
    this.entering = true;
    try {
      await this.ensureLocation(n);
    } catch {
      await this.showLocationError();
      return;
    } finally {
      this.entering = false;
    }
    this.curFarm()?.persist();
    g.switchLocation(n);
    this.build(g, n);
    this.dropOthers(n);
    const target = scene === "farm" ? this.farms[n] : this.towns[n];
    if (!target) return;
    this.show(target);
    this.farms[n].refresh();
    this.towns[n].refresh();
    if (scene === "town") this.towns[n].entered();
    // первый приход в локацию 2–5 — комикс location_N_comix (exe 0x524600: метка location_N_comix, показ - 0x516ef0).
    // Метку ставим только перед самим показом: если комикс не дошёл (перезагрузка, смена сцены), он покажется при следующем входе.
    if (n >= 2 && !g.marks.includes(`comix_${n}`)) {
      void this.presentationQueue.then(async () => {
        if (g.marks.includes(`comix_${n}`)) return;
        g.marks.push(`comix_${n}`);
        if (!(await this.playComic(String(n)))) g.marks = g.marks.filter((mark) => mark !== `comix_${n}`);
      });
    }
  }

  /** Новая игра или загрузка сохранения/слота. */
  start(fresh: boolean, difficulty: Difficulty = "casual", slot: number | null = null): boolean {
    const g = fresh ? newGame(this.rules, this.ctx) : fromSave(this.rules, this.ctx, slot);
    if (!g) return false;
    if (fresh) g.difficulty = difficulty;
    void this.openGame(g, fresh);
    return true;
  }

  private async openGame(g: Game, fresh: boolean) {
    try {
      await this.ensureLocation(g.loc);
      await loadImages(this.rules.lazy_images.map);
    } catch {
      await this.showLocationError();
      return;
    }
    if (fresh) clearSave(this.ctx);
    for (const f of Object.values(this.farms)) f.destroy({ children: true });
    for (const t of Object.values(this.towns)) t.destroy({ children: true });
    this.worldMap?.destroy({ children: true });
    for (const k of Object.keys(this.farms)) delete this.farms[Number(k)];
    for (const k of Object.keys(this.towns)) delete this.towns[Number(k)];
    for (const k of Object.keys(this.questsLeft)) delete this.questsLeft[Number(k)];
    this.game = g;
    g.onTrophy = (name, level) => {
      this.presentationQueue = this.presentationQueue.then(async () => {
        if (this.game === g) await trophyAwardPopup(this.world, this.rules, name, level);
      }).catch((error) => console.warn("Не удалось показать награду", name, error));
    };
    this.worldTut?.destroy({ children: true });
    this.worldTut = new Tutorial(this.rules, g, () => audio.options.warnings);
    this.build(g, g.loc);
    this.dropOthers(g.loc);
    this.worldMap = new WorldMap(this.rules, g, {
      openTown: (n) => this.enter(g, n, "town"),
      openFarm: (n) => this.enter(g, n, "farm"),
      close: () => {
        const home = this.towns[g.loc];
        if (home) this.show(home);
      },
      hasQuests: (n) => (this.towns[n] ? this.towns[n].hasQuests() : this.questsLeft[n] ?? true),
    }, this.worldTut);
    this.world.addChild(this.worldMap, this.worldTut);
    audio.playMusic("game");
    // новая игра начинается в городе: слуга ждёт Айрис с письмом (квест old_servant)
    const startScene = fresh ? this.towns[g.loc] : this.farms[g.loc];
    if (startScene) this.show(startScene);
    if (fresh) this.towns[g.loc]?.entered();
  }

  /** Кадр таймера: подсказки/карта идут всегда, ферма и город — когда открыты. */
  tick(dt: number, speed: number, blocked: boolean) {
    this.worldTut?.update(dt);
    if (this.worldMap?.visible) this.worldMap.update(dt);
    if (blocked) return;
    this.curFarm()?.update(dt * speed);
    const town = this.curTown();
    if (town?.visible) town.update(dt);
  }
}
