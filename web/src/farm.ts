// Ферма первой локации «Фермы Айрис»: подготовка к дню (магазин на объектах) → день → итоги.
import { Container, Sprite } from "pixi.js";
import { audio } from "./audio";
import { BouquetScreen } from "./bouquets";
import { CELL_H, CELL_W, PathGrid, cellNear } from "./pathgrid";
import { continueDayOverlay } from "./screens";
import { BugArriver, newArriverState, bugForDifficulty, parseBugSpec } from "./bug-arriver";
import { Bug, Helper } from "./bugs";
import { Hud } from "./hud";
import { efficiencyRaised, productivityRaised } from "./names";
import { LevelUp } from "./levelup";
import { skillNotice, splash, WeatherFx } from "./notices";
import { rgb } from "./popfont";
import { family, RidgeView } from "./ridge";
import { fmt, type Place, rand, type Rules, type StorageLevel } from "./rules";
import type { Game, PlantSave } from "./state";
import { Reminder, Tutorial } from "./tutorial";
import { QuestScreen } from "./questscreen";
import type { WellDef } from "./rules";
import { wellDef, wellImage, wellName, wellOffer } from "./well";
import { Statue } from "./statue";
import { rollPrize } from "./prizes";
import { ParticleLayer } from "./particles";
import { DayTimer, WellControl, ECONOM_POUR_LEFT, ECONOM_POUR_MULT, bonusTier, comboDamage, dayWarning, rollDayWeather } from "./farm-sim";
import { Filled, spread } from "./filled";
import { FarmShop } from "./farm-shop";
import { dialog, floatPoints, image, loadImages, roundButton, tex, toast } from "./ui";

type Mode = "shop" | "day";

/** controls/time из properties: углы стрелки дня (рад.), положение картинки и точка вращения в ней. */
const CLOCK_ANGLE = [0, 1.57];
const CLOCK_POS = [20, 2];
const CLOCK_PIVOT = [85, 7];

export interface FarmEvents {
  /** «В Город» (to_town: 193; -110). */
  toTown(): void;
  /** «Меню» на левой панели. */
  toMenu(): void;
  /** Завершён день (для таблицы результатов). */
  dayEnded(): void;
}

/**
 * Где Робин начинает день на ферме: свободная от препятствий точка. На ферме 1, 3 и 5 хватает исходной (255; 285), а на 2-й там стоят
 * ящики, на 4-й — бочки (клетка (10; 19) сетки занята); точки — ближайшие клетки, свободные вместе с соседями (Робин занимает квадрат 3 × 3).
 */
const HELPER_HOME: Record<number, [number, number]> = { 2: [175, 315], 4: [200, 345] };

export class Farm extends Container {
  private mode: Mode = "shop";
  /** Пауза: меню, окна умений и т. п. — таймеры дня стоят. */
  paused = false;
  readonly ridges: RidgeView[] = [];
  private readonly weatherFx = new WeatherFx();
  private readonly objects = new Container();
  private readonly shop: FarmShop;
  private readonly top = new Container();
  private readonly screens = new Container();
  readonly ui = new Container();
  /** Частицы, летящие к панели: приз (effects/prizes) и плод (effects/product). */
  private readonly flyFx = new ParticleLayer();
  private readonly hud: Hud;
  private readonly tutorial: Tutorial;
  private readonly barrels: Filled[] = [];
  private readonly boxes: Filled[] = [];
  private readonly well: Sprite;
  private pail: Filled;
  /** Статуи фермы по виду (сова, Нептун, алтарь, горн, часы) и показанные уровни. */
  private statues: Statue[] = [];
  /** Часы: замедление вредителей (поле фермы +0x834, 1 — нет) и сколько ему ещё длиться, с. */
  private slow = 1;
  private slowLeft = 0;
  /** Призы на земле (лежат до конца дня, exe 0x42f1f0) и горн: сколько ещё призвать и пауза до следующего. */
  private prizes: { sprite: Sprite; name: string }[] = [];
  private horn = { left: 0, timer: 0, specs: [] as string[], prizeK: 0 };
  /** Удар подряд в серии (exe поле фермы +0x708). */
  private hitCombo = 0;
  /** Последний показанный множитель урона серии (exe: HintLayer +0x124): «Урон» повторяется, только когда он меняется. */
  private comboShown = 0;
  /** Картинки, из которых собрано текущее ведро (меняются с уровнем колодца). */
  private pailKey = "";
  private readonly startBtn: Container;
  private readonly townBtn: Container;
  /** «Закончить День» — досрочное завершение, на месте кнопки «Начать День». */
  private readonly pointer: Sprite;
  private readonly weatherIcon: Sprite;
  private readonly weatherIconSmall = new Sprite();
  private readonly clockSmall = new Container();
  private readonly clockBig = new Container();
  private bouquets: BouquetScreen | null = null;
  private readonly day = new DayTimer();
  private harvestedToday = 0;
  private expToday = 0;
  private bugs: Bug[] = [];
  /** «Нажмите эту кнопку для начала дня» каждые 10 с, когда растение уже куплено (exe 0x48e960, метка first_vegetation). */
  private readonly startReminder = new Reminder("farm");
  /** Напоминание о неиспользованных очках умений: пузырь level_up у значка уровня, если очки так и не потрачены. */
  private readonly levelReminder = new Reminder("farm_level");
  // состояние волн хранится в игре (по локации): между днями и при уходе с фермы не сбрасывается
  private readonly arriver: BugArriver;
  /** Картинка метки-препятствия (дерево-идол 5-й локации растёт по меткам treemark_N). */
  private readonly markLayer = new Container();
  private markShown = "";
  private helper: Helper | null = null;
  /** Колодец: секунды до готовности следующего ведра. */
  /** Колодец (WellControl, 0x4afac0): пауза после использования и наполнение ведра в секундах (0 … fill_time). */
  /** Серии быстрых действий: сбор и полив считаются отдельно. */
  private readonly combo = { gather: 1, pour: 1 };
  private readonly wellCtrl = new WellControl();
  private endPrompt: Container | null = null;

  private unsubscribe: () => void = () => undefined;

  destroy(options?: Parameters<Container["destroy"]>[0]) {
    this.unsubscribe();
    super.destroy(options);
  }

  constructor(private readonly rules: Rules, private readonly game: Game, private readonly events: FarmEvents) {
    super();
    this.shop = new FarmShop(rules, game, {
      ridges: () => this.ridges,
      statues: () => this.statues,
      ui: () => this.ui,
      tutorial: () => this.tutorial,
      well: () => this.well,
      mode: () => this.mode,
      hasBouquets: () => !!this.bouquets,
      afterPurchase: () => this.afterPurchase(),
      markTutorial: (flag) => this.markTutorial(flag),
      addRidge: (place) => this.addRidge(place),
      renderStorages: () => this.renderStorages(),
      syncWell: () => this.syncWell(),
      openBouquets: () => this.openBouquets(),
    });
    this.arriver = new BugArriver((game.arrivers[rules.location] ??= newArriverState()));
    const t = rules.texts;
    // нажатие по пустой земле днём — «лишний клик» (награда target_clicks)
    const ground = image(rules.bg_image);
    ground.eventMode = "static";
    ground.on("pointertap", () => {
      if (this.mode === "day" && !this.paused) this.game.trophyBook.missClick();
    });
    this.addChild(ground, this.markLayer, this.objects, this.weatherFx, this.shop.layer, this.top, this.screens, (this.tutorial = new Tutorial(rules, game, () => audio.options.warnings)));
    this.hud = new Hud(rules, game, { openLevelUp: () => this.openLevelUp(), openQuests: () => this.openQuests(), menu: () => this.openMenu() });
    this.ui.addChild(this.flyFx);
    this.addChild(this.hud, this.ui);
    // подсказки стоят над панелью, чтобы их было видно
    this.addChild(this.tutorial);

    // ---------------- колодец и ведро (location_1.xml: well_00, well_pail_00); уровень и картинку ставит syncWell
    const wl = wellDef(this.rules, this.game);
    this.well = image("well");
    this.well.eventMode = "static";
    this.well.cursor = "default"; // «pour» включает syncWellCursor
    this.well.on("pointertap", () => this.tapWell());
    this.well.on("pointerover", () => this.shop.setBuyTarget("well"));
    // вода в ведре — тот же Filled, что у бочки: картинка воды опускается на pail_height при пустом ведре (0x40d110)
    this.pail = this.makePail(wl);
    // где стоит ведро — game_screen/well_ctrl/<ведро> (exe 0x4146b0 берёт его по имени ведра), ставит placePail
    this.objects.addChild(this.well, this.pail);

    // ---------------- статуи фермы (root/shop/location_N/<вид>): нажать, пока светится, — эффект вида
    for (const [kind, def] of Object.entries(rules.statues ?? {})) {
      const st = new Statue(kind, def);
      st.eventMode = "static";
      st.on("pointertap", () => this.tapStatue(st));
      st.on("pointerover", () => this.shop.setBuyTarget(kind));
      this.statues.push(st);
      this.objects.addChild(st);
    }

    // ---------------- часы дня (whether_time_ctrl) и круглые кнопки (start_day: 527; -110, to_town: 193; -110)
    const clock = this.clockBig;
    clock.addChild(image("clock_back"));
    this.pointer = image("clock_pointer");
    // стрелка: rotate_pos 20; 2 и rotate_center 85; 7 из controls/time — вращение вокруг (105; 9) элемента (0x4b02d0)
    this.pointer.anchor.set(CLOCK_PIVOT[0] / this.pointer.texture.width, CLOCK_PIVOT[1] / this.pointer.texture.height);
    this.pointer.position.set(CLOCK_POS[0] + CLOCK_PIVOT[0], CLOCK_POS[1] + CLOCK_PIVOT[1]);
    // значок погоды прижат к правому верхнему углу элемента (0x4b0b70: x = ширина − ширина картинки, y = 0)
    this.weatherIcon = image("weather_normal");
    this.weatherIcon.position.set(111 - this.weatherIcon.width, 0);
    clock.addChild(this.pointer, this.weatherIcon, image("clock_fore"));
    clock.position.set(689, 0);
    // exe 0x58b5e0: флаг «малые часы» (+0x28) ставится при создании фермы (0x584cb6) и больше не снимается, так что в оригинале
    // всегда рисуются только small_back, значок погоды и small_fore (справа вплотную к краю, y = 0); циферблата и стрелки нет
    clock.visible = true;
    const sb = image("weather_back");
    sb.x = 111 - sb.width - 51;
    const sf = image("weather_fore");
    sf.x = 111 - sf.width - 51;
    this.clockSmall.addChild(sb, this.weatherIconSmall, sf);
    this.clockSmall.position.set(689 + 51, 0);
    this.setWeatherIcon("weather_normal");
    this.startBtn = roundButton(t.buttons.start_new_day ?? "Начать День", () => void this.startDay());
    // в XML 527; −110, но кнопка заходит на часы дня — сдвинута влево, чтобы не накладываться на них
    this.startBtn.position.set(482 + 103, -110 + 99);
    // подсказка start_day уже экспортирована со сдвигом под эту кнопку (export_mf1.py), здесь правила не меняются
    this.townBtn = roundButton(t.buttons.to_town_from_shop ?? "В Город", () => {
      audio.play("btn_simple_button_activated");
      this.events.toTown();
    });
    this.townBtn.position.set(193 + 103, -110 + 99);
    // часы дня рисуются поверх кнопки «Начать День»: её правый край заходит под них
    this.top.addChild(this.startBtn, this.townBtn, clock, this.clockSmall);

    // ---------------- сохранение
    this.buildRidges();
    game.countPlants = (n) => this.ridges.filter((r) => r.plant?.name === n).length;
    game.savedPlants.forEach((p, i) => p && this.ridges[i]?.setPlant(p.name, p));
    this.restoreIdolBranches();
    // veg_name грядки — слот: квест add_vegetation сажает растение на грядку той же семьи (addVegetation).
    // Дерево-идол и ветки в 5-й локации появляются по ходу квестов (flower сажает idol_tree, цепочка меток
    // treemark_2…6 — ветки), а не стоят с начала: иначе сбор плода открыл бы финал (mega_fruit) сразу по
    // прибытии, минуя цепочку отростков. Ранее здесь была предпосадка — предположение по данным, от него
    // отказались (порядок квестов нарушался, проверено прогоном).
    if (!game.savedPlants.length && rules.location === 1) {
      // vegetations_at_start: стартовое растение уже растёт на первой грядке
      rules.start.vegetations.forEach((v, i) => this.ridges[i]?.setPlant(v));
    }
    this.renderStorages();
    this.syncHelper();
    this.syncMarks();
    this.unsubscribe = game.onChange(() => this.renderStats());
    this.enterShop();
  }

  /** Грядки фермы: начальные (set_ridges может оставить только часть) и купленные. */
  private ridgeKey() {
    return `${this.game.quests.ridgeCap ?? ""}|${this.game.boughtRidges.join(",")}`;
  }

  private builtRidgeKey = "";

  private buildRidges() {
    const { rules, game } = this;
    rules.ridges.slice(0, game.quests.ridgeCap ?? rules.ridges.length).forEach((p) => this.addRidge(p));
    game.boughtRidges.forEach((i) => this.addRidge(rules.ridges_for_sale[i]));
    this.builtRidgeKey = this.ridgeKey();
  }

  /** Квест (set_ridges) поменял число грядок — ферма перестраивается; растения остаются на грядках, что уцелели. */
  private syncRidges() {
    if (this.builtRidgeKey === this.ridgeKey()) return;
    const saved = this.ridges.map((r) => r.savePlant());
    for (const r of this.ridges) r.destroy({ children: true });
    this.ridges.length = 0;
    this.buildRidges();
    saved.forEach((p, i) => p && this.ridges[i]?.setPlant(p.name, p));
  }

  /** Старые сохранения могли потерять выданные квестом отростки при засыхании. */
  private restoreIdolBranches() {
    if (this.rules.location !== 5) return;
    const granted: Record<string, string> = {
      blue_branch_1: "treemark_3",
      green_branch_1: "treemark_4",
      red_branch_1: "treemark_5",
      yellow_branch_1: "treemark_6",
    };
    for (const ridge of this.ridges) {
      const name = ridge.place.veg;
      if (ridge.plant || !name || !granted[name] || !this.game.hasMark(granted[name])) continue;
      const root = this.rules.vegetations[name]?.degrade_to_vegetation;
      if (root && this.rules.vegetations[root]) ridge.setPlant(root);
    }
  }

  // ================================================================ режимы

  /** Значок погоды: прижат к правому верхнему углу окна (exe 0x58b5e0: x = ширина элемента − ширина значка, y = 0). */
  private setWeatherIcon(name: string) {
    this.weatherIcon.texture = tex(name);
    this.weatherIcon.x = 111 - this.weatherIcon.width;
    this.weatherIconSmall.texture = tex(name);
    this.weatherIconSmall.position.set(111 - this.weatherIconSmall.width - 51, 0);
  }

  private enterShop() {
    this.mode = "shop";
    this.startBtn.visible = true;
    this.townBtn.visible = true;
    this.pointer.rotation = CLOCK_ANGLE[0];
    for (const r of this.ridges) r.pause();
    this.weatherFx.set("normal");
    this.setWeatherIcon("weather_normal");
    this.syncWell();
    this.shop.render();
    this.renderStats();
    this.persist();
    this.shop.hints();
  }

  private async startDay() {
    if (this.paused) return;
    const t = this.rules.texts;
    audio.play("btn_simple_button_activated");
    const plants = this.ridges.filter((r) => r.plant).length;
    if (!plants) return toast(this.ui, "Сначала посадите растение");
    const free = this.game.storageMax - this.game.storageCount();
    const reason = dayWarning(plants, this.game.water, free);
    const warning = reason === "low_water" ? t.warnings.low_water
      : reason === "full_storage" ? (t.warnings.full_storage ?? "Нет места на складе. \\n\\nВсе равно начать день?")
      : reason === "low_storage_capacity" ? t.warnings.low_storage_capacity : "";
    if (warning && audio.options.warnings) {
      const r = await dialog(this.ui, {
        offsetX: 30,
        body: fmt(warning),
        buttons: [{ text: t.buttons.yes ?? "Да", value: "ok" }, { text: t.buttons.no ?? "Нет", value: "no" }],
      });
      if (r !== "ok") return;
    }
    this.tutorial.hide();
    this.mode = "day";
    this.day.start(this.game.dayCur);
    this.harvestedToday = 0;
    this.expToday = 0;
    this.startBtn.visible = false;
    this.townBtn.visible = false;
    this.shop.clear();
    this.syncWell();
    // начало дня (0x411ba3): ведро полное, пауза сброшена; замедление часов снимается (0x42f6b0)
    this.slow = 1;
    this.slowLeft = 0;
    this.hitCombo = 0;
    this.game.trophyBook.dayStarted(this.ridges.filter((r) => r.plant).length);
    this.wellCtrl.startDay(wellDef(this.rules, this.game));
    this.pail.level = this.wellCtrl.frac(wellDef(this.rules, this.game));
    const w = rollDayWeather(this.game.day);
    this.game.weather = w;
    this.weatherFx.set(w);
    this.setWeatherIcon(w === "normal" ? "weather_normal" : `weather_${w}`);
    for (const rid of this.ridges) {
      rid.resetThirst();
      rid.setDay(true);
      rid.resume();
    }
    this.helper?.startDay();
    // TutorialLayer при старте дня (exe 0x4765e0): после первого дня first_flower уже не нужна; в первый день — пузырь у растения
    // (offset −20; −80 из tutorial/first_flower). Подсказки «первых» событий бывают только на ферме 1 — на других флаги ставятся сразу
    if (this.game.day > 1) this.markTutorial("first_flower");
    if (this.game.loc !== 1) for (const id of ["first_no_water", "first_no_room", "first_vegetation_dead"]) this.markTutorial(id);
    const flowerAt = this.ridges.find((x) => x.plant);
    if (flowerAt) {
      const b = flowerAt.base();
      this.tutorial.show("first_flower", b[0] - 20, b[1] - 80);
    }
    audio.play("day_start");
    this.renderStats();
  }

  /**
   * «Быстрый Сбор» / «Быстрый Полив»: нажали вскоре после созревания / после того, как растение захотело пить.
   * Три ступени по времени (окно 1 с по v из exe). Возвращает опыт за действие целиком: base × множитель или base.
   */
  private bonusEvent(kind: "gather" | "pour", seconds: number, x: number, y: number, baseExp: number) {
    const tier = bonusTier(seconds);
    if (!tier) return baseExp;
    // серия (HintLayer +0x78 у сбора, +0x7c у полива): начинается с 1, после каждого бонуса растёт; при N > 1 к названию добавляется « xN»
    const n = this.combo[kind];
    this.combo[kind] = n + 1;
    this.showBonus(`fast_${kind}${tier.suffix}`, x, y, n);
    this.game.trophyBook.fastAction();
    return baseExp * tier.mult;
  }

  /** Окно быстрого действия закрылось, а плод не собран / растение не полито — серия начинается заново (0x49ef20). */
  private windowMissed(kind: "gather" | "pour") {
    this.combo[kind] = 1;
  }

  private showBonus(key: string, x: number, y: number, count = 1) {
    const name = this.rules.texts.bonus_events[key] ?? key;
    toast(this.ui, count > 1 ? `${name} x${count}` : name, x, y - 20, 0.85);
    audio.play("product_appear");
  }

  /**
   * Время дня вышло: игра стоит, поле затемнено, по центру круглая кнопка «Закончить День» (continue_day_screen, 347; 197);
   * день заканчивается по нажатию.
   */
  private promptEndDay() {
    if (this.endPrompt) return;
    audio.play("day_end"); // звук конца дня — в тот же миг, когда появляется кнопка, а не после нажатия
    this.endPrompt = continueDayOverlay(this.ui, this.rules, {
      resume: () => undefined,
      endDay: () => {
        this.endPrompt?.destroy({ children: true });
        this.endPrompt = null;
        void this.endDay();
      },
    });
  }

  private async endDay() {
    this.mode = "shop";
    // вредители уходят вместе с днём
    for (const b of this.bugs) b.destroy({ children: true });
    // призы лежат до конца дня (exe 0x42f1f0 чистит их список), горн замолкает
    for (const p of this.prizes) p.sprite.destroy();
    this.prizes = [];
    this.horn.left = 0;
    this.bugs = [];
    this.helper?.rest();
    // день кончился — у растений жажда сбрасывается, засохшие на вид возвращаются к норме, несобранные плоды пропадают
    for (const r of this.ridges) {
      r.resetThirst();
      r.clearProducts();
    }
    const day = this.game.day;
    this.game.trophyBook.dayEnded();
    // exe 0x42f670: на границе дней BugArriver выбирает новую волну — длинные паузы группы не переносятся
    this.arriver.nextDay();
    this.game.nextDay();
    this.events.dayEnded();
    this.game.changed();
    // итоги дня — только если включены в опциях (в оригинале после «Закончить День» сразу начинается подготовка)
    if (audio.options.dayStats) {
      this.paused = true;
      await dialog(this.ui, {
        offsetX: 30,
        title: `${this.rules.texts.stats.day_title} ${day}`,
        body: `Собрано плодов: ${this.harvestedToday}\nОпыта получено: ${this.expToday}\nНа складе: ${this.game.storageCount()} / ${this.game.storageMax}`,
        buttons: [{ text: this.rules.texts.buttons.ok ?? "OK", value: "ok" }],
      });
      this.paused = false;
    }
    this.enterShop();
  }

  update(dt: number) {
    this.hud.blinkOn = true; // умения можно улучшать в любое время, в том числе днём (на время окна день на паузе)
    this.hud.tick(dt);
    this.flyFx.update(dt);
    // днём окно подсказки с затемнением ставит игру на паузу до «Закрыть» (exe 0x476cd0); простой пузырь — нет, он гаснет через 10 с
    // в день — большие часы со стрелкой, вне дня — малое окно погоды
    this.clockBig.visible = this.mode === "day";
    this.clockSmall.visible = this.mode !== "day";
    const waiting = this.mode === "day" && this.tutorial.blocking;
    this.tutorial.update(dt);
    this.bouquets?.update(dt);
    if (this.paused || waiting) return;
    if (this.mode !== "day" && !this.bouquets && this.startBtn.visible && !this.ui.children.some((c) => c.label === "modal")) {
      this.startReminder.tick(dt, this.tutorial, this.game.tutorial.includes("@first_vegetation"), () => this.tutorial.show("start_day_baloon", 630, 70, true));
      this.levelReminder.tick(dt, this.tutorial, this.game.skillPoints > 0, () => this.tutorial.show("level_up", 52, 140));
    }
    this.weatherFx.update(dt);
    // Робин работает только в течение дня, между днями его на ферме нет
    if (this.helper) this.helper.visible = this.mode === "day" && !this.helper.gone;
    this.syncWellCursor();
    if (this.mode !== "day") return;
    if (this.endPrompt) return;
    for (const r of this.ridges) r.update(dt);
    // disable_bug_wave: отключённые квестом вредители не появляются
    const name = this.arriver.tick(this.rules, dt, !this.bugs.some((b) => !b.dead), this.rules.weather[this.game.weather]?.bug_arrive ?? 1, this.game.quests.pestsKey ?? "", this.game.difficulty);
    if (name && !this.game.quests.bugsOff?.includes(parseBugSpec(name).name)) this.spawnBug(name);
    // горн (0x504650): по вредителю в секунду, первый сразу; множитель приза каждого + prize_k горна
    if (this.horn.left > 0 && (this.horn.timer -= dt) <= 0) {
      this.horn.timer = 1;
      this.horn.left -= 1;
      const allowed = this.horn.specs.filter((s) => bugForDifficulty(s, this.game.difficulty));
      const spec = allowed[Math.floor(Math.random() * allowed.length)];
      const bug = spec ? this.spawnBug(spec) : null;
      if (bug && this.horn.prizeK > 0) bug.prizeMul += this.horn.prizeK;
    }
    for (const b of this.bugs) {
      b.update(dt * this.slow); // часы замедляют вредителей
      // вредитель через 3 с после появления ставит в очередь подсказку «Это вредитель» (exe: таймер +0x3c = 3 в конструкторе Bug, 0x405a2c)
      if (b.hintIn > 0 && (b.hintIn -= dt) <= 0 && !b.dead) this.tutorial.show("bug", b.x, b.y - 40);
    }
    this.bugs = this.bugs.filter((b) => !b.destroyed);
    this.helper?.update(dt, this.bugs, this.ridges, (r) => this.waterRidge(r, true), () => this.pathGrid(this.helper ?? undefined));
    this.sortObjects();
    this.updateWell(dt);
    for (const st of this.statues) {
      st.update(dt);
      st.cursor = st.active ? "pointer" : "default";
    }
    // часы (0x5057d0): замедление держится max_activete_time секунд, потом снова 1
    if (this.slowLeft > 0 && (this.slowLeft -= dt) <= 0) this.slow = 1;
    const { tick, ended } = this.day.tick(dt);
    // стрелка часов проходит верхнюю половину циферблата за день
    this.pointer.rotation = CLOCK_ANGLE[0] - (CLOCK_ANGLE[1] - CLOCK_ANGLE[0]) * (1 - this.day.frac(this.game.dayCur));
    // последние пять секунд тикают часы (звук tick.ogg)
    if (tick !== null) audio.play("tick");
    if (ended) this.promptEndDay();
  }

  // ================================================================ опыт и особые умения

  private gainExp(n: number, x: number, y: number, label = `+${n}`, color?: number) {
    if (n <= 0) return;
    const before = this.game.level;
    this.game.addExp(n);
    this.expToday += n;
    floatPoints(this.ui, label, x, y, color);
    if (this.game.level > before) {
      audio.play("level_up");
      // заметный лист-уведомление на каждый новый уровень (подсказка level_up показывается только один раз и только с включённым туториалом)
      const [cur, need] = this.game.levelProgress;
      skillNotice(this.ui, `${this.rules.texts.stats.hero_title} ${this.game.level}!\nМожно улучшить умение`, cur, need, rgb(255, 205, 70));
      this.tutorial.show("level_up", 52, 140);
    }
  }

  /** Счётчик к особому умению (убито вредителей вида / собрано плодов вида); при пороге — новый уровень и лист-уведомление. */
  private specific(kind: "attack" | "product", key: string, name: string) {
    const g = this.game;
    const table = kind === "attack" ? g.attackSpecific : g.productSpecific;
    const counter = kind === "attack" ? g.kills : g.gathered;
    const levels = this.rules.skill_events[kind === "attack" ? "kill_bugs_specific" : "gather_product"] ?? [];
    const lvl = table[key] ?? 0;
    if (lvl >= levels.length) return;
    counter[key] = (counter[key] ?? 0) + 1;
    if (counter[key] < levels[lvl].value) return;
    table[key] = lvl + 1;
    counter[key] = 0;
    // склонения для благозвучности: «Продуктивность Ромашки увеличена», «Эффективность против улитки повышена»
    const text = kind === "attack" ? efficiencyRaised(key, name) : productivityRaised(key, name);
    const next = levels[lvl + 1]?.value ?? 0;
    skillNotice(this.ui, text, 0, next, kind === "attack" ? rgb(214, 65, 135) : rgb(102, 190, 2));
    audio.play("level_up");
  }

  // ================================================================ грядки

  private addRidge(place: Place) {
    const r = new RidgeView(place, this.rules, this.game, {
      tap: (ridge) => this.tapRidge(ridge),
      manual: () => this.game.quests.manualWork !== false,
      // кнопки «Посадить растение» и «Продать» по одной: стоят на грядке под курсором, пока курсор не перейдёт на другую
      hover: (ridge) => this.shop.hoverRidge(ridge),
      windowMissed: (kind) => this.windowMissed(kind),
      say: (s, x, y) => {
        toast(this.ui, s, x, y);
      },
      harvested: (_ridge, product, x, y, ripeFor) => {
        audio.play("product_harvest");
        const water = this.rules.products[product]?.bonuses === "add_water";
        // вода кактуса летит в бочки, а не в ящик, и не считается собранным цветком (медали, умения по виду)
        this.flyToPanel("pq", product, x, y, water ? [32, 355] : [77, 240], water ? "water" : "product");
        // плод дерева-идола — метка mega_fruit, открывающая финальный квест (exe 0x479260: при сборе
        // с растения idol_tree — 0x413610 — ставится метка mega_fruit, 0x44c2c0)
        if (_ridge.plant?.name === "idol_tree" && !this.game.marks.includes("mega_fruit")) {
          this.game.marks.push("mega_fruit");
        }
        const base = this.rules.products[product]?.exp ?? 0;
        const exp = this.bonusEvent("gather", ripeFor, x, y - 40, base);
        this.harvestedToday += 1;
        this.renderStorages();
        this.gainExp(exp, x, y - 10);
        if (water) return;
        this.game.trophyBook.gathered(product);
        const fam = family(product);
        this.specific("product", fam, this.rules.texts.names[fam] ?? fam);
        if (this.game.storageCount() >= this.game.storageMax) this.tutorial.show("first_no_room", x, y);
      },
      // первое засыхание: подсказка с исключением — растение остаётся, указатель — на самом растении
      spareDry: (ridge) => {
        const p = ridge.plant;
        if (!p) return false;
        const view = p.view;
        return this.tutorial.show("first_vegetation_dead", ridge.x + view.x + view.width / 2, ridge.y + view.y + view.height / 2);
      },
      died: (ridge, reason) => {
        audio.play("vegetation_die");
        const at = { x: ridge.x + ridge.anchorPoint[0], y: ridge.y - 20 }; // координаты фермы (toGlobal дал бы экранные)
        if (ridge.plant) {
          toast(this.ui, "Отросток ослаб. Полейте его.", at.x, at.y);
          return;
        }
        toast(this.ui, reason === "thirst" ? "Растение засохло" : "Растение съедено", at.x, at.y);
        this.game.trophyBook.plantDied(reason);
      },
      grew: () => audio.play("vegetation_upgrade"),
      hungry: (ridge) => {
        audio.play("vegetation_hunger");
        const b = ridge.base();
        this.tutorial.show("water", b[0], b[1] - 30);
      },
      appeared: (_ridge, x, y) => {
        audio.play("product_appear");
        this.tutorial.show("flower", x, y);
      },
    });
    this.ridges.push(r);
    this.objects.addChild(r);
    this.sortObjects();
  }

  /** Ниже на экране — ближе к зрителю. */
  private sortObjects() {
    const key = (c: Container) => ("depth" in c ? (c.depth as number) : c.y + c.height);
    this.objects.children.sort((a, b) => key(a) - key(b));
  }

  // ================================================================ вредители и Робин

  /** Сетка проходимости вредителей: стены локации, колодец с ведром, купленные бочки и ящики, грядки (obstacle / dynamic_obstacle из XML). */
  private pathGrid(self?: Bug | Helper) {
    const grid = new PathGrid();
    for (const o of this.rules.obstacles) grid.add(o);
    const mark = this.activeMark();
    if (mark?.image) grid.add(mark);
    const g = this.game;
    if (g.well) {
      grid.add(wellDef(this.rules, this.game));
      grid.add(wellDef(this.rules, this.game).pail);
    }
    this.rules.water_storage.slice(0, g.barrels).forEach((l) => grid.add({ position: l.obstacle, dimensions: l.dimensions }));
    this.rules.product_storage.slice(0, g.boxes).forEach((l) => grid.add({ position: l.obstacle, dimensions: l.dimensions }));
    for (const r of this.ridges) grid.add(r.place);
    // другие вредители занимают клетки вокруг следующей путевой точки (0x4b2290 → 0x446d40), свою клетку вредитель освобождает
    for (const b of this.bugs) if (b !== self && !b.dead) grid.addUnit(...b.footprint());
    // Робин занимает клетки так же (0x4545c0), сам себе не мешает
    if (this.helper && this.helper !== self && this.helper.visible) grid.addUnit(...this.helper.footprint());
    return grid;
  }

  /** Вредитель по строке волны или горна «snail!@1*2$3» (имя, модификаторы и флаг «!», exe 0x41bad0). */
  private spawnBug(spec: string): Bug | null {
    const { name, mods, bang } = parseBugSpec(spec);
    if (!this.rules.bugs[name]) return null;
    const [x, y] = this.rules.arrive_positions[Math.floor(Math.random() * this.rules.arrive_positions.length)];
    const folder = this.rules.bugs[name].folder;
    const bug = new Bug(name, this.rules, {
      lifeK: this.game.difficultyRules.bug_life,
      ridges: () => this.ridges,
      grid: (self) => this.pathGrid(self),
      say: (s, sx, sy) => toast(this.ui, s, sx, sy),
      hurt: () => audio.play("bug_hit"),
      bit: () => audio.play("bug_attack"),
      killed: (b) => {
        audio.play("bug_die");
        const def = this.rules.bugs[b.kind];
        const key = def.folder;
        this.gainExp(b.exp, b.x, b.y - 40);
        this.game.trophyBook.bugKilled();
        // призы (exe 0x410300): $N — N гарантированных из всех ступеней, иначе один бросок по prizes_set фермы
        if (b.prizes > 0) for (let i = 0; i < b.prizes; i++) this.dropPrize(b.prizeMul, true, b.x, b.y);
        else this.dropPrize(b.prizeMul, false, b.x, b.y);
        this.specific("attack", key, this.rules.texts.bug_names[key] ?? key);
      },
      drop: (item, bx, by) => this.dropItem(item, bx, by),
    }, x, y + (Math.random() - 0.5) * 40);
    // удар игрока: оружие simple_sword из items.xml + умение «борьба с вредителями» + особая атака по виду
    bug.on("pointertap", (e) => {
      e.stopPropagation();
      if (this.mode !== "day" || this.paused) return;
      const g = this.game;
      // урон = оружие · (1 + attack) · (1 + attack_specific_<вид>) — так в exe (0x415045)
      const dmg = this.rules.weapon_attack * (1 + g.bonus("attack", "attack")) * (1 + g.attackSpecificBonus(folder));
      bug.hit(dmg * this.comboHit(bug, e.getLocalPosition(bug)));
    });
    // «!» в строке (exe 0x4197a0 ставит флаг +0x8b вызовом 0x410560) — и без модификаторов тоже
    bug.hasBang = bang;
    if (mods) bug.applyMods(mods);
    this.bugs.push(bug);
    this.objects.addChild(bug);
    return bug;
  }

  /**
   * Серия ударов (exe 0x430370): попал по вредителю — и по его мишени, если она есть, — счётчик + 1, новая мишень,
   * множитель — damage последней строки combo_set, где удар подряд ≥ comobos_count. Мимо мишени — серия сбрасывается,
   * мишень пропадает, множитель 1. Таймер combo_time в exe только отсчитывается и серию не сбрасывает; сбрасывает её
   * ещё начало дня (0x42f224).
   *
   * Надпись (слушатель HintLayer 0x565410): только с 3-го удара, шрифт `root/bonus_events_white/font`, цвет
   * RGB(232,102,102), по центру вредителя (его точка +0x98). Строка одна: «Комбо N»; если множитель изменился с
   * прошлого показа и не равен 1,0 — ещё « Урон xM» (последний показанный множитель хранится в HintLayer +0x124).
   */
  private comboHit(bug: Bug, local: { x: number; y: number }) {
    if (!bug.hitsComboTarget(local.x, local.y)) {
      bug.clearComboTarget();
      this.hitCombo = 0;
      return 1;
    }
    this.hitCombo += 1;
    bug.setComboTarget();
    const mult = comboDamage(this.hitCombo, this.rules.combo_set ?? []);
    if (this.hitCombo >= 3) {
      const be = this.rules.texts.bonus_events ?? {};
      let text = `${be.combo_hits ?? "Комбо "}${this.hitCombo}`;
      if (mult !== this.comboShown) {
        this.comboShown = mult;
        if (mult !== 1) text += ` ${be.damages ?? "Урон x"}${mult}`;
      }
      toast(this.ui, text, bug.x, bug.y - 40, 0.62, rgb(232, 102, 102));
    }
    return mult;
  }

  /** Бросок приза из вредителя по prizes_set фермы (exe 0x431e40).  */
  private dropPrize(mul: number, force: boolean, x: number, y: number) {
    const name = rollPrize(this.rules.prizes_set ?? [], this.rules.dropped_items ?? {}, mul, force, this.game.difficulty);
    if (name) this.placePrize(name, x, y);
  }

  /**
   * Приз на земле: первая проходимая клетка сетки в радиусе 3 от точки (exe 0x428870). Подбирается нажатием по
   * картинке (0x430370, 0x4b54d0).
   */
  private placePrize(name: string, x: number, y: number, exact = false) {
    const it = this.rules.dropped_items?.[name];
    if (!it) return;
    const sprite = image(`prize_${it.image}`);
    sprite.anchor.set(0.5, 0.8);
    // exe ищет свободную клетку сетки в радиусе 3 от точки вредителя (0x428870); берём первую проходимую.
    // приз алтаря (0x4fe7d0 → 0x432890, единственный вызов) кладётся ровно в точку, без поиска клетки: точка лежит на самой статуе,
    // и поиск свободной клетки уводил бы его вбок
    const grid = this.pathGrid();
    const near = exact ? null : cellNear(grid, grid.cellOf(x, y), 3);
    const px = near ? near[0] * CELL_W + CELL_W / 2 : x;
    const py = near ? near[1] * CELL_H + CELL_H / 2 : y;
    if (exact) {
      // точка алтаря (position + сдвиг в пределах drop_offset) — левый верхний угол картинки приза: при размере 65 × 80 низ приза
      // приходится на y 580–600, то есть на нижнюю ступеньку алтаря (его основание — y 510–593)
      sprite.anchor.set(0, 0);
      sprite.position.set(Math.max(120, Math.min(800 - sprite.width, px)), Math.min(600 - sprite.height, py));
      // приз лежит на самой статуе — рисуем его поверх неё (порядок по глубине иначе спрятал бы его за картинкой статуи)
      Object.assign(sprite, { depth: 5e5 });
    } else {
      sprite.position.set(
        Math.max(120 + sprite.width / 2, Math.min(800 - sprite.width / 2, px)),
        Math.max(120, Math.min(590, py)),
      );
    }
    sprite.eventMode = "static";
    sprite.cursor = "gather_product";
    const entry = { sprite, name };
    sprite.on("pointertap", (e) => {
      e.stopPropagation();
      this.collectPrize(entry);
    });
    this.prizes.push(entry);
    this.objects.addChild(sprite);
    // tutorial/prize: «Иногда из вредителей выпадают различные ценности…» (exe флаг фермы +0x6fc)
    this.tutorial.show("prize", sprite.x, sprite.y - 40);
  }

  /**
   * Сбор приза (exe 0x566a80): «exp» — опыт, «gold» — золото (в 5-й локации надпись про кристаллы), «water» — вода,
   * но только сколько влезет в бочки. Надпись «+N …» цветом приза (float_string_color).
   */
  private collectPrize(entry: { sprite: Sprite; name: string }) {
    if (this.paused) return;
    const it = this.rules.dropped_items?.[entry.name];
    const i = this.prizes.indexOf(entry);
    if (!it || i < 0) return;
    this.prizes.splice(i, 1);
    const { x, y } = entry.sprite;
    // приз летит к своему счётчику на панели за effects/prizes time = 0,6 с (опыт — полоска, золото — монеты, вода — бочки);
    // вода летит «водяным» полётом (exe 0x413610 различает product / water / prizes по имени предмета)
    this.flyToPanel("pp", it.image, x, y, it.kind === "exp" ? [86, 115] : it.kind === "gold" ? [83, 475] : [32, 355], it.kind === "water" ? "water" : "prizes");
    entry.sprite.destroy();
    const ev = this.rules.texts.events ?? {};
    const color = rgb(...it.color);
    const g = this.game;
    if (it.kind === "exp") {
      this.gainExp(it.value, x, y - 30, fmt(ev.dropped_item_exp ?? "+%value% Опыт", { value: it.value }), color);
    } else if (it.kind === "gold") {
      g.gold += it.value;
      const key = this.rules.location === 5 ? "dropped_item_crystal" : "dropped_item_gold";
      floatPoints(this.ui, fmt(ev[key] ?? "+%value%", { value: it.value }), x, y - 30, color);
    } else {
      const add = Math.min(it.value, g.waterMax - g.water);
      if (add > 0) {
        g.water += add;
        floatPoints(this.ui, fmt(ev.dropped_item_water ?? "+%value% Вода", { value: add }), x, y - 30, color);
      }
    }
    g.changed();
    this.renderStorages();
  }

  /**
   * Приз или плод летит к счётчику панели за 0,6 с (effects: prizes / product / water time) частицами effect.psi с картинкой
   * data/particles/{prizes,products}/<имя>. Путь и ведение эмиттера — как в exe (ParticleLayer.fly); вид полёта — по имени
   * предмета (exe 0x413610): product (плод), water (приз-вода: гравитация = остаток) или prizes (остальные призы).
   */
  private flyToPanel(
    tag: "pp" | "pq",
    name: string,
    x: number,
    y: number,
    to: [number, number],
    kind: "prizes" | "product" | "water" = tag === "pq" ? "product" : "prizes",
  ) {
    const img = `${tag}_${name.toLowerCase()}`;
    void loadImages([img]).then(() => this.flyFx.fly("effect", img, [x, y], to, kind)).catch(() => undefined);
  }

  /** Предмет выпадает, только пока квест разрешил (enable_bug_item count). */
  private dropItem(item: string, x: number, y: number) {
    const g = this.game;
    // Старые сохранения: задание уже требует предмет (например, 60 клешней краба), а лимит падения
    // не сохранился — досчитываем его по журналу, иначе предмет невозможно получить.
    const need = g.itemNeed(item);
    const left = item === "crab_claw" ? need : Math.max(g.bugItems[item] ?? 0, need);
    if (left <= 0) return;
    g.bugItems[item] = left - 1;
    g.items[item] = (g.items[item] ?? 0) + 1;
    const icon = image(`item_${item}`);
    icon.anchor.set(0.5);
    icon.position.set(x, y - 30);
    this.ui.addChild(icon);
    let t = 0;
    const fly = () => {
      if (icon.destroyed) return;
      t += 1 / 60;
      icon.y -= 1;
      icon.alpha = 1 - t;
      if (t >= 1) return void icon.destroy();
      requestAnimationFrame(fly);
    };
    requestAnimationFrame(fly);
    const count = `+1 (${g.items[item]})`;
    const message = item === "crab_claw" ? `Клешня краба ${count}`
      : item === "small_bug_jaw" ? `Рога рогача ${count}` : count;
    toast(this.ui, message, x, y - 60);
  }

  /**
   * Метки-препятствия (marks_obstacle): показывается картинка последней поставленной метки списка; пока ни одна не поставлена —
   * первая (дерево-идол 5-й локации растёт по treemark_1…6 и с начала — росток treemark_1; в данных loc5 marks_obstacle
   * идёт treemark_1→6, метки ставятся игровой логикой роста).
   */
  private activeMark() {
    const list = this.rules.marks_obstacle ?? [];
    return [...list].reverse().find((m) => this.game.hasMark(m.mark)) ?? list[0] ?? null;
  }

  private syncMarks() {
    const m = this.activeMark();
    if ((m?.mark ?? "") === this.markShown) return;
    this.markShown = m?.mark ?? "";
    this.markLayer.removeChildren().forEach((c) => c.destroy());
    if (!m?.image) return;
    const s = image(m.image);
    s.position.set(...m.position);
    this.markLayer.addChild(s);
  }

  /** Робин появляется после квеста слуги (enable_helper). */
  private syncHelper() {
    if (!this.game.helper && this.helper) {
      // disable_helper: Робин уходит с фермы
      this.helper.destroy({ children: true });
      this.helper = null;
    }
    if (!this.game.helper || this.helper) return;
    const helper = (this.helper = new Helper(this.rules, this.game, HELPER_HOME[this.rules.location] ?? [255, 285]));
    helper.visible = this.mode === "day";
    // нажатие по жаждущему Робину поит его (exe 0x430370 → 0x4c80b0): расходуется вода, срок жажды заводится заново
    helper.onClick = () => {
      if (this.mode !== "day") return;
      if (!helper.thirsty) return helper.canBoost ? helper.boost() : undefined;
      if (this.game.water <= 0) return toast(this.ui, this.rules.texts.events?.no_water ?? "Нет воды", helper.x, helper.y - 80);
      this.game.water -= 1;
      this.game.changed();
      helper.drink();
      audio.play("vegetation_pour");
    };
    this.objects.addChild(this.helper);
  }

  /** Условие квеста have_empty_ridge. */
  hasEmptyRidge() {
    return this.ridges.some((r) => !r.plant && !r.place.plain);
  }

  private tapRidge(r: RidgeView) {
    if (this.paused) return;
    if (this.mode === "shop") {
      // между днями нажатие на пустую грядку — то же, что кнопка «Посадить растение»
      if (r.plant) return;
      if (this.shop.cantAffordSeed()) return this.shop.notEnough();
      void this.shop.chooseSeed(r);
      return;
    }
    if (this.mode !== "day") return;
    // enable_manual_work = false (экзамен в 3-й локации): поливает только Робин
    if (this.game.quests.manualWork === false) return;
    this.waterRidge(r);
  }

  private waterRidge(r: RidgeView, free = false) {
    if (!r.plant || !r.thirsty) return;
    if (!free && this.game.water <= 0) {
      const at = { x: r.x + r.anchorPoint[0], y: r.y - 30 };
      toast(this.ui, this.rules.texts.events.no_water ?? "Нет Воды", at.x, at.y);
      // подсказка обещает «сейчас мы заполним вашу бочку» — при первом показе бочки заполняются
      if (this.tutorial.show("first_no_water", at.x, at.y + 30)) {
        this.game.water = this.game.waterMax;
        this.game.changed();
        this.renderStorages();
      }
      return;
    }
    const exp = r.plant.def.exp_for_pour ?? 0;
    const info = r.thirstInfo();
    if (r.water()) {
      if (!free) this.game.water -= 1;
      // опыт и бонусы начисляет слушатель на событие полива, кто бы ни поливал — игрок или Робин (0x422e40)
      let gained = exp;
      const at = { x: r.x + r.anchorPoint[0], y: r.y - 30 };
      // «Экономный Полив» (exe проверяет раньше быстрого и на нём выходит): растению оставалось меньше 3 с — опыт ×2
      if (info.left < ECONOM_POUR_LEFT) {
        this.showBonus("econom_pour", at.x, at.y);
        gained = exp * ECONOM_POUR_MULT;
      } else gained = this.bonusEvent("pour", info.seconds, at.x, at.y, exp);
      audio.play("vegetation_pour");
      const b = r.base();
      splash(this.objects, b[0], b[1] - 20);
      this.gainExp(gained, b[0], b[1] - 60);
      this.game.changed();
      this.renderStorages();
    }
  }

  // ================================================================ колодец и бочки

  /**
   * Колодец (exe: WellItem 0x4510b0, WellControl 0x4afac0 / 0x4afc80 / 0x4afb30): поля delay = 20, fill_time = 1,
   * water_capacity = 5, pail_height = 17. В начале дня ведро полное. Пока пауза не кончилась, она убывает; потом
   * наполнение растёт на dt за кадр до fill_time. Нажатие отдаёт round(наполнение / fill_time · water_capacity) литров
   * (не больше свободного места в бочках; при нуле ничего не происходит), после чего наполнение 0 и пауза delay секунд.
   */
  private updateWell(dt: number) {
    const w = wellDef(this.rules, this.game);
    this.wellCtrl.update(dt, w);
    this.pail.level = this.wellCtrl.frac(w);
  }

  /** Курсор с бочкой над колодцем и ведром — только днём и пока в ведре есть вода. */
  private syncWellCursor() {
    const w = wellDef(this.rules, this.game);
    const cursor = this.mode === "day" && this.game.well && this.wellCtrl.liters(w) > 0 ? "pour" : "default";
    this.well.cursor = cursor;
    this.pail.cursor = cursor;
  }

  private tapWell() {
    if (!this.game.well) return toast(this.ui, "Колодец нужно купить");
    if (this.mode !== "day" || this.paused) return;
    const w = wellDef(this.rules, this.game);
    const room = this.game.waterMax - this.game.water;
    const n = this.wellCtrl.take(w, room);
    if (n <= 0) return room <= 0 ? toast(this.ui, "Бочки полны") : undefined;
    this.game.water += n;
    this.pail.level = 0;
    audio.play("well_use");
    this.game.changed();
    this.renderStorages();
    toast(this.ui, `+${n} л`, this.pail.x + 30, this.pail.y - 10);
  }

  private renderStorages() {
    const place = (list: Filled[], levels: StorageLevel[], owned: number, base: string, content: string, mask: string, onTap?: () => void) => {
      while (list.length < owned) {
        const lv = levels[list.length];
        // у бочек локации свои картинки (barrel_01 / _04 / _05 по resource.xml)
        const [b, c, m] = lv.images ?? [base, content, mask];
        const f = new Filled(b, c, m, lv.progress_height);
        f.position.set(lv.position[0], lv.position[1]);
        if (onTap) {
          f.eventMode = "static";
          f.cursor = "buy";
          f.on("pointertap", onTap);
        }
        list.push(f);
        this.objects.addChild(f);
      }
    };
    place(this.barrels, this.rules.water_storage, this.game.barrels, "barrel", "barrel_water", "barrel_mask");
    place(this.boxes, this.rules.product_storage, this.game.boxes, this.rules.box_image, this.rules.box_content_image, this.rules.box_mask_image);
    // запас делится между ёмкостями по порядку (в exe — равными долями)
    if (this.barrels.length) spread(this.barrels, this.game.waterMax ? this.game.water / this.game.waterMax : 0);
    if (this.boxes.length) spread(this.boxes, this.game.storageMax ? this.game.storageCount() / this.game.storageMax : 0);
    this.syncWell();
    this.shop.syncStatues();
    this.sortObjects();
  }

  /**
   * Колодец виден, только когда куплен; между днями (после первого заработка) он показан полупрозрачным с предложением купить,
   * в течение дня непроданного колодца нет.
   */
  private syncWell() {
    const owned = this.game.well;
    const w = wellDef(this.rules, this.game);
    const name = owned ? wellName(this.rules, this.game) : wellOffer(this.rules, this.game).name;
    const img = w.image === undefined ? wellImage(this.rules, name) : w.image;
    if (img) this.well.texture = tex(img);
    this.well.position.set(w.position[0] + w.image_offset[0], w.position[1] + w.image_offset[1]);
    // ведро своё у каждого уровня (у 2–5-й локаций оно и есть фонтан / родник / акведук) — пересобираем при смене
    const key = (w.pail_images ?? []).join();
    if (key !== this.pailKey) {
      const old = this.pail;
      this.pail = this.makePail(w);
      this.pail.level = old.level;
      this.objects.addChildAt(this.pail, this.objects.getChildIndex(old));
      old.destroy({ children: true });
    }
    const shown = owned || (this.mode === "shop" && this.game.hasMark("shop_well"));
    this.well.visible = shown && !!img;
    this.well.alpha = owned ? 1 : 0.5;
    // пока колодец не куплен, ведро видно только там, где оно и есть колодец (нет своей картинки) — полупрозрачным
    this.pail.visible = owned || (shown && !img);
    this.pail.alpha = owned ? 1 : 0.5;
    this.placePail(w);
  }

  /** Ведро уровня: картинки root/<ведро>/pail|water|mask; без данных — ведро первой фермы. */
  private makePail(w: WellDef) {
    const [base, water, mask] = w.pail_images?.length ? w.pail_images : ["pail", "pail_water", "pail_mask"];
    this.pailKey = (w.pail_images ?? []).join();
    const p = new Filled(base, water, mask, w.pail_height);
    p.level = 1;
    p.eventMode = "static";
    p.cursor = "default";
    p.on("pointertap", () => this.tapWell());
    p.on("pointerover", () => this.shop.setBuyTarget("well"));
    return p;
  }

  /** Ведро стоит в game_screen/well_ctrl/<ведро>; рисуется поверх колодца (у 2–5-й — по своему нижнему краю). */
  private placePail(w: WellDef) {
    if (w.pail_pos) this.pail.position.set(...w.pail_pos);
    else this.pail.position.set(w.pail.position[0] - 10, w.pail.position[1] - 30);
    this.pail.sortKey = this.well.visible ? this.well.y + this.well.height + 1 : null;
  }

  // ================================================================ магазин на объектах

  /** Нажатие на светящуюся статую — эффект вида (exe: виртуальный метод +0x20). */
  private tapStatue(st: Statue) {
    if (this.mode !== "day" || this.paused || !(this.game.statues[st.kind] ?? 0)) return;
    if (!st.tap()) return;
    const p = st.level!.params;
    const num = (k: string) => Number(p[k] ?? 0);
    const cx = st.x + (this.rules.statues?.[st.kind]?.dimensions[0] ?? 0) / 2;
    if (st.kind === "owl") {
      // опыт (0x569750) = ⌊exp · остаток / длина активности⌋ + 1, «+N Опыт» (root/events/@dropped_item_exp)
      const exp = Math.trunc(num("exp") * st.leftAtTap) + 1;
      this.gainExp(exp, cx, st.y + 20, fmt(this.rules.texts.events?.dropped_item_exp ?? "+%value% Опыт", { value: exp }));
    } else if (st.kind === "neptun") {
      // Нептун (0x503b00): урон rand(min_damage..max_damage) каждому вредителю, но не насмерть — жизнь не ниже 0.1.
      // prize_k прибавляется к множителю приза вредителя (+0x100)
      const dmg = rand(num("min_damage"), num("max_damage"));
      if (dmg <= 0) return;
      for (const b of this.bugs) {
        if (b.dead || b.life <= 0.1) continue;
        b.hit(dmg < b.life ? dmg : b.life - 0.1);
        if (num("prize_k") > 0) b.prizeMul += num("prize_k");
      }
    } else if (st.kind === "clock") {
      // часы (0x505730): все вредители фермы замедляются в slow_k раз на max_activete_time секунд (0x5057d0);
      // замедляются их анимации и укусы (0x40f4c8, 0x58e8d0), день идёт как обычно
      this.slow = num("slow_k") || 1;
      this.slowLeft = num("max_activete_time");
    } else if (st.kind === "altar") {
      // алтарь (0x4fe7d0): случайный приз из items в точку position + случайный сдвиг в пределах drop_offset
      const items = String(p.items ?? "").split(";").map((x) => x.trim()).filter(Boolean);
      const name = items[Math.floor(Math.random() * items.length)];
      const at = String(p.position ?? "").split(";").map(Number);
      const off = String(p.drop_offset ?? "0;0").split(";").map(Number);
      if (name && at.length === 2) this.placePrize(name, at[0] + Math.random() * off[0], at[1] + Math.random() * off[1], true);
    } else if (st.kind === "horn") {
      // горн (0x504bc0): призвать round(rand(min_bugs..max_bugs)) вредителей из bugs, по одному в секунду
      this.horn = {
        left: Math.trunc(rand(num("min_bugs"), num("max_bugs")) + 0.5), timer: 0,
        specs: String(p.bugs ?? "").split(";").map((x) => x.trim()).filter(Boolean), prizeK: num("prize_k"),
      };
    }
  }

  // ================================================================ цветочный магазин и окно умений

  private openBouquets() {
    if (this.bouquets) return;
    // exe 0x46fa10: открыли продажу — пузырь sell_prod снят, и с этого момента показывается подсказка о покупке воды
    this.markTutorial("@can_buy_water");
    this.markTutorial("@sell_prod");
    this.shop.clear();
    this.top.visible = false;
    this.tutorial.hide();
    this.bouquets = new BouquetScreen(this.rules, this.game, () => {
      this.bouquets = null;
      this.top.visible = true;
      this.afterPurchase();
    });
    this.screens.addChild(this.bouquets);
    const tut = this.tutorial;
    const screen = this.bouquets;
    // обзор окна (bouquets_1…4), затем по состоянию: возьмите цветок → перетащите на место → цена → продажа по одному → «Назад»
    const first = this.rules.bouquets[0]?.[0] ?? "";
    const takeFlower = () => {
      const at = screen.flowerSpot(first);
      if (at && !this.game.tutorial.includes("bouquet_take_flower")) tut.show("bouquet_take_flower", at[0], at[1] - 10);
    };
    screen.hooks = {
      picked: (p) => {
        if (p !== first || this.game.tutorial.includes("bouquet_drag_to_target")) return;
        if (!this.game.tutorial.includes("bouquet_take_flower")) this.game.tutorial.push("bouquet_take_flower");
        const at = screen.targetSpot(p);
        if (at) tut.show("bouquet_drag_to_target", at[0], at[1] - 10);
      },
      dropped: () => tut.hide(),
      completed: () => {
        tut.show("full_bouquet", 0, 0, false, () =>
          tut.show("bouquet_show_sell_button", 200, 185, false, () => tut.show("bouquet_show_back", 469, 556)));
      },
    };
    tut.show("bouquets_1", 469, 80, false, () =>
      tut.show("bouquets_2", 469, 300, false, () => tut.show("bouquets_3", 200, 300, false, () => tut.show("bouquets_4", 200, 220, false, takeFlower))));
  }

  openLevelUp() {
    if (this.paused) return;
    this.paused = true;
    const screen = new LevelUp(this.rules, this.game, !!this.game.helper, () => {
      this.paused = false;
      this.persist();
    });
    this.ui.addChild(screen);
  }

  /** Окно заданий; на время окна день стоит на паузе. */
  openQuests() {
    if (this.paused) return;
    this.paused = true;
    this.ui.addChild(new QuestScreen(this.game, () => (this.paused = false)));
  }

  /** Действие квеста add_vegetation: растение name на первую свободную грядку. */
  addVegetation(name: string) {
    // set_ridges в том же наборе действий только запоминает новое число грядок; применяем его до посадки,
    // иначе растения сверх старого числа грядок теряются (loc4 exams: c2b/c3b/c4b/c5b).
    this.syncRidges();
    // ветка дерева-идола садится на свою особую грядку (та же ветка другого цвета — нет): add_vegetation blue_branch_1 → blue_branch_*
    const family = name.replace(/_\d+$/, "");
    const own = this.ridges.find((r) => r.place.plain && r.place.veg?.replace(/_\d+$/, "") === family);
    if (own && this.rules.vegetations[name]) {
      own.setPlant(name);
      this.afterPurchase();
      return true;
    }
    const ridge = this.ridges.find((r) => !r.plant && !r.place.plain);
    if (!ridge || !this.rules.vegetations[name]) return false;
    ridge.setPlant(name);
    this.afterPurchase();
    return true;
  }

  /** Действие квеста remove_vegetation: убрать все растения name. */
  removeVegetation(name: string) {
    for (const r of this.ridges) if (r.plant?.name === name) r.clearPlant();
    this.afterPurchase();
  }

  removeAllPlants() {
    for (const r of this.ridges) if (!r.place.plain) r.clearPlant();
    this.afterPurchase();
  }

  /** Ферма снова на экране (после города): обновить магазин и цифры. */
  refresh() {
    this.game.countPlants = (n) => this.ridges.filter((r) => r.plant?.name === n).length;
    this.syncRidges();
    this.syncHelper();
    this.syncMarks();
    this.shop.render();
    this.renderStats();
    this.persist();
    this.shop.hints();
  }

  /** Флаг «действие сделано» для пузырей обучения (в exe — множество GameHolder, 0x442160). */
  private markTutorial(flag: string) {
    if (!this.game.tutorial.includes(flag)) this.game.tutorial.push(flag);
  }

  private afterPurchase() {
    this.game.changed();
    this.shop.render();
    this.persist();
  }

  // ================================================================ прочее

  /** Экран сменили — подсказки фермы убираются. */
  dismissTutorial() {
    this.tutorial.dismiss();
  }

  /** Меню игры (кнопка «Меню» панели — на ферме и в городе). */
  openMenu() {
    this.events.toMenu();
  }

  private renderStats() {
    this.hud.update();
    this.renderStorages();
  }

  /** Автосохранение или запись текущей фермы в ручной слот 1…5 (из меню игры, exe SavedSlots). */
  exportSave() {
    return this.game.serialize(this.ridges.map((ridge) => ridge.savePlant()));
  }

  persist(slot: number | null = null) {
    const plants: (PlantSave | null)[] = this.ridges.map((r) => r.savePlant());
    return this.game.save(plants, slot);
  }

  /** Для отладки из консоли. */
  debug() {
    return { mode: this.mode, ridges: this.ridges, game: this.game };
  }
}
