// Главное меню (main_menu) и вступительный комикс (first_comics).
import { Container, Graphics, Rectangle } from "pixi.js";
import type { PopLabel } from "./popfont";
import { rgb } from "./popfont";
import type { Rules } from "./rules";
import { fmt } from "./rules";
import { comicsCaption, saveLoadScreen, selectDifficultyScreen } from "./screens";
import { hasSave, type GameContext } from "./game-context";
import type { Difficulty } from "./state";
import { COLOR, dialog, H, image, loadImages, pop, roundButton, textButton, unloadImages, W } from "./ui";

export interface MenuEvents {
  play(fresh: boolean, difficulty?: Difficulty, slot?: number | null): boolean;
  options(): void;
  highscores(): void;
  trophies(): void;
  about(): void;
  /** Титры (CreditsScreen 0x518aa0): открывается кнопкой version в углу меню. */
  credits(): void;
  /** Имя текущего игрока и переход к выбору игрока (main_change_user). */
  userName(): string | null;
  changeUser(): void;
}

/**
 * Кадры комикса в порядке рассказа; каждый — набор прямоугольников (x, y, ширина, высота) по чёрным разделителям картинки;
 * у четвёртого кадра второй прямоугольник — свиток для подписи.
 */
const COMICS_PANELS: [number, number, number, number][][] = [
  [[0, 0, 332, 300]], // родители и девушка у дома
  [[333, 0, 303, 235]], // замок
  [[636, 0, 164, 250]], // мастерская
  [[0, 300, 333, 210], [0, 508, 664, 92]], // девушка с письмом; снизу — свиток для подписи
  [[333, 235, 265, 275]], // лошадь
  [[598, 250, 202, 350]], // девушка у дома
];
/** Пауза между кадрами и длительность появления кадра, с. */
const COMICS_GAP = 1.6;
const COMICS_FADE = 0.7;
/** После последнего кадра: пауза и проявление кнопки, с. */
const COMICS_BUTTON_WAIT = 0.8;
const COMICS_BUTTON_FADE = 0.6;

export class Menu extends Container {
  private readonly overlay = new Container();
  private greeting: PopLabel | null = null;

  constructor(private readonly rules: Rules, private readonly events: MenuEvents, private readonly ctx: GameContext) {
    super();
    const t = rules.texts;
    const b = t.buttons_menu;
    this.addChild(image("menu_bg"));
    // логотип main_menu/logotype: data/main_menu/title в (222; -11)
    const title = image("menu_title");
    title.position.set(222, -11);
    this.addChild(title);
    // пункты main_menu на каменной плите: стиль menu (шрифт Main-normal, при наведении Main-normal-active),
    // рамка 250×40, текст по центру, наклон angle = 0.03 рад
    const item = (text: string, x: number, y: number, onTap: () => void) => {
      const l = textButton(text, onTap, "menu", 250 - 18);
      l.position.set(x + 125, y + 20);
      l.rotation = 0.03;
      this.addChild(l);
    };
    item(b.game_adventure || "Кампания", 104, 234, () => void this.adventure());
    item(b.options || "Опции", 106, 273, () => this.events.options());
    item(b.menu_highscores || "Результаты", 117, 308, () => this.events.highscores());
    item(b.menu_trophy_room || "Награды", 118, 344, () => this.events.trophies());
    // на месте «Выхода» (118; 383), которого в браузере нет, — «Об игре»
    item("Об игре", 118, 383, () => this.events.about());
    // кнопка version (25; 570) 38×25, стиль root/button_styles/version: подписи нет — exe читает ProductVersion
    // из ресурса game.exe (0x6234f0), а у этой сборки ресурса VERSIONINFO нет, так что кнопка невидима,
    // но кликабельна и открывает титры (CreditsScreen 0x518aa0, обработчик 0x532740)
    const version = new Container();
    version.eventMode = "static";
    version.hitArea = new Rectangle(0, 0, 38, 25);
    version.position.set(25, 570);
    version.on("pointertap", () => this.events.credits());
    this.addChild(version);
    this.addChild(this.overlay);
  }

  /**
   * «Приветствую, %name%, если это не Вы, нажмите сюда» (main_menu/logoff: рамка 320×72 в (230; 121), текст по центру,
   * шрифт logoff белым, при наведении logoff-active с цветом 175;125;250). Текст в ru.xml уже разбит на три строки.
   */
  refreshUser() {
    this.greeting?.destroy();
    this.greeting = null;
    const name = this.events.userName();
    if (!name) return;
    const text = fmt(this.rules.texts.users?.main_change_user ?? "Приветствую, %name%, если это не Вы, нажмите сюда", { name });
    const l = pop(text, "logoff", COLOR.white, { align: "center" });
    const hover = pop(text, "logoff-active", rgb(175, 125, 250), { align: "center" });
    hover.anchor.set(0, 0);
    hover.visible = false;
    hover.eventMode = "none";
    l.addChild(hover);
    l.anchor.set(0.5, 0.5);
    l.position.set(230 + 160, 121 + 36);
    l.eventMode = "static";
    l.cursor = "pointer";
    const glyphs = () => l.children.filter((c) => c !== hover);
    l.on("pointerover", () => ((hover.visible = true), glyphs().forEach((c) => (c.visible = false))));
    l.on("pointerout", () => ((hover.visible = false), glyphs().forEach((c) => (c.visible = true))));
    l.on("pointertap", () => this.events.changeUser());
    this.greeting = l;
    this.addChildAt(l, this.children.indexOf(this.overlay) >= 0 ? this.children.indexOf(this.overlay) : this.children.length);
  }

  private async adventure() {
    const t = this.rules.texts;
    const hasAutosave = hasSave(this.ctx);

    // new_or_continue_game «Цветка Стихий»: кнопки столбиком — новая игра (310; 140), продолжить (175),
    // загрузить (210), вернуться (245)
    const r = await dialog(this.overlay, {
      body: hasAutosave ? fmt(t.new_game.text) : "Загрузить сохранение или начать новую игру?",
      stack: true,
      buttons: [
        { text: t.buttons_menu.new_game || "Новая Игра", value: "new" },
        ...(hasAutosave ? [{ text: t.buttons_menu.continue_game || "Продолжить", value: "continue" }] : []),
        { text: t.buttons_menu.menu_load || "Загрузить", value: "load" },
        { text: t.buttons.return || "Вернуться", value: "cancel" },
      ],
    });
    if (r === "continue") {
      if (this.events.play(false)) return;
      const next = await dialog(this.overlay, {
        body: "Не удалось загрузить автосохранение. Можно выбрать ручное сохранение.",
        buttons: [
          { text: t.buttons_menu.menu_load || "Загрузить", value: "load" },
          { text: t.buttons.return || "Вернуться", value: "cancel" },
        ],
      });
      if (next === "load") this.load();
      return;
    }
    if (r === "load") return this.load();
    if (r !== "new") return;
    if (!hasAutosave) return this.newGame();
    const ok = await dialog(this.overlay, {
      body: fmt(t.new_game.confirmation),
      buttons: [{ text: t.buttons.yes || "Да", value: "ok" }, { text: t.buttons.no || "Нет", value: "no" }],
    });
    if (ok === "ok") this.newGame();
  }

  /** Экран загрузки (load_game) поверх меню: без подтверждения — текущей игры ещё нет. */
  private load() {
    saveLoadScreen(this.overlay, this.rules, "load", {
      close: () => undefined,
      pick: (slot) => this.events.play(false, undefined, slot),
    }, this.ctx);
  }

  /** Новая игра: выбор сложности (select_difficult_screen), затем комикс. */
  private async newGame() {
    const difficulty = await selectDifficultyScreen(this.overlay, this.rules);
    if (!difficulty) return;
    await loadImages(["comics", "comics_clean"]);
    this.comics(difficulty);
  }

  /** Комикс о письме слуги — перед началом новой игры. Кадры появляются по очереди; щелчок показывает следующий (или все оставшиеся сразу). */
  private comics(difficulty: Difficulty) {
    const layer = new Container();
    layer.addChild(new Graphics().rect(0, 0, W, H).fill(0x000000));
    const panels = COMICS_PANELS.map((r, index) => {
      const c = new Container();
      const mask = new Graphics();
      for (const rect of r) mask.rect(...rect);
      mask.fill(0xffffff);
      // у последнего кадра — копия без нарисованной «лужи» кнопки (tools/make_comics_clean.py): вместо неё оригинальная round_button
      c.addChild(image(index === COMICS_PANELS.length - 1 ? "comics_clean" : "comics"));
      c.addChild(mask);
      c.mask = mask;
      c.alpha = 0;
      layer.addChild(c);
      return c;
    });
    // подпись лежит на нижней полосе и появляется, когда начался нижний ряд кадров
    const caption = comicsCaption(this.rules, "1");
    caption.alpha = 0;
    layer.addChild(caption);
    const go = () => {
      layer.destroy({ children: true });
      void unloadImages(["comics", "comics_clean"]);
      this.events.play(true, difficulty);
    };
    const ok = roundButton(this.rules.texts.buttons_menu.continue_game || "Продолжить", go);
    // first_comics/ok: 612; 517 — кнопка уходит за нижний край
    ok.position.set(612 + 103, 517 + 99);
    // подложка перевёрнута (ободок снизу), подпись остаётся прямой и лежит в видимой части экрана (y ≈ 570);
    ok.children[0].rotation = Math.PI; // ободок снизу, как в оригинале
    // подпись — по стилю кнопки first_comics/ok (menu_small): золотистый шрифт меню, при наведении светлеет; её размер вписывается в ободок
    ok.children[1].visible = false;
    const label = textButton(this.rules.texts.buttons_menu.continue_game || "Продолжить", go, "menuSmall");
    label.position.set(0, -36);
    ok.addChild(label);
    // все кадры уже на экране — кнопка рисуется сразу, без задержки и проявления
    layer.addChild(ok);
    this.overlay.addChild(layer);

    // показ по очереди: i — сколько кадров уже начали появляться, t — время с начала появления последнего
    // все кадры показываются сразу, затем (после короткой паузы) появляется кнопка
    let shown = panels.length;
    let t = COMICS_FADE;
    let last = performance.now();
    const next = () => {
      if (shown >= panels.length) return;
      shown += 1;
      t = 0;
    };
    layer.eventMode = "static";
    layer.on("pointertap", () => {
      // щелчок мимо кнопки: если кадр ещё появляется — сразу весь, иначе следующий
      if (shown > 0 && t < COMICS_FADE) {
        panels[shown - 1].alpha = 1;
        t = COMICS_FADE;
      }
      if (shown >= panels.length) {
        t = Math.max(t, COMICS_FADE + COMICS_BUTTON_WAIT + COMICS_BUTTON_FADE); // кнопку сразу
        return;
      }
      next();
    });
    const tick = () => {
      if (layer.destroyed) return;
      const now = performance.now();
      const dt = (now - last) / 1000;
      last = now;
      t += dt;
      if (shown < panels.length && t >= COMICS_GAP) next();
      caption.alpha = shown >= 4 ? 1 : 0;
      for (let i = 0; i < shown; i++) panels[i].alpha = i < shown - 1 ? 1 : Math.min(1, t / COMICS_FADE);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}
