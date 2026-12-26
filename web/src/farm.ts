// Ферма первой локации «Фермы Айрис»: подготовка к дню (магазин на объектах) → день → итоги.
import { Container } from "pixi.js";
import { audio } from "./audio";
import { BouquetScreen } from "./bouquets";
import { continueDayOverlay } from "./screens";
import { Hud } from "./hud";
import { efficiencyRaised, productivityRaised } from "./names";
import { LevelUp } from "./levelup";
import { skillNotice, splash, WeatherFx } from "./notices";
import { rgb } from "./popfont";
import { family, type RidgeEvents, type RidgeView } from "./ridge";
import { fmt, type Rules } from "./rules";
import type { Game } from "./state";
import { Reminder, Tutorial } from "./tutorial";
import { QuestScreen } from "./questscreen";
import { Statue } from "./statue";
import { altarPrize, clockSlow, hornSummon, neptunStrike, owlExp } from "./statue-effect";
import { ParticleLayer } from "./particles";
import { ActionCombo, DayTimer, ECONOM_POUR_LEFT, ECONOM_POUR_MULT, dayWarning, rollDayWeather } from "./farm-sim";
import { FarmShop } from "./farm-shop";
import { FarmStorages } from "./farm-storages";
import { FarmPrizes } from "./farm-prizes";
import { FarmCritters } from "./farm-critters";
import { RidgeField } from "./farm-ridges";
import { FarmClock } from "./farm-clock";
import { dialog, floatPoints, image, loadImages, roundButton, toast } from "./ui";

type Mode = "shop" | "day";

export interface FarmEvents {
  /** «В Город» (to_town: 193; -110). */
  toTown(): void;
  /** «Меню» на левой панели. */
  toMenu(): void;
  /** Завершён день (для таблицы результатов). */
  dayEnded(): void;
}

export class Farm extends Container {
  private mode: Mode = "shop";
  /** Пауза: меню, окна умений и т. п. — таймеры дня стоят. */
  paused = false;
  readonly ridges: RidgeView[] = [];
  /** Грядки: построение, перестройка квестами, посадка/уборка (farm-ridges.ts). */
  private readonly field: RidgeField;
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
  /** Колодец, ведро, бочки и ящики (отрисовка и клики — в farm-storages.ts). */
  private readonly storages: FarmStorages;
  /** Статуи фермы по виду (сова, Нептун, алтарь, горн, часы) и показанные уровни. */
  private statues: Statue[] = [];
  /** Часы: замедление вредителей (поле фермы +0x834, 1 — нет) и сколько ему ещё длиться, с. */
  private slow = 1;
  private slowLeft = 0;
  /** Призы, дропы и серия ударов (farm-prizes.ts) и горн: сколько ещё призвать и пауза до следующего. */
  private readonly prizes: FarmPrizes;
  private horn = { left: 0, timer: 0, specs: [] as string[], prizeK: 0 };
  private readonly startBtn: Container;
  private readonly townBtn: Container;
  private readonly clock = new FarmClock();
  private bouquets: BouquetScreen | null = null;
  private readonly day = new DayTimer();
  private harvestedToday = 0;
  private expToday = 0;
  /** «Нажмите эту кнопку для начала дня» каждые 10 с, когда растение уже куплено (exe 0x48e960, метка first_vegetation). */
  private readonly startReminder = new Reminder("farm");
  /** Напоминание о неиспользованных очках умений: пузырь level_up у значка уровня, если очки так и не потрачены. */
  private readonly levelReminder = new Reminder("farm_level");
  /** Вредители, волны, Робин и метки-препятствия (farm-critters.ts). */
  private readonly critters: FarmCritters;
  /** Картинка метки-препятствия (дерево-идол 5-й локации растёт по меткам treemark_N). */
  private readonly markLayer = new Container();
  /** Серии быстрых действий: сбор и полив считаются отдельно. */
  private readonly combo = new ActionCombo();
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
      well: () => this.storages.well,
      mode: () => this.mode,
      hasBouquets: () => !!this.bouquets,
      afterPurchase: () => this.afterPurchase(),
      markTutorial: (flag) => this.markTutorial(flag),
      addRidge: (place) => {
        this.field.add(place);
      },
      renderStorages: () => this.storages.render(),
      syncWell: () => this.storages.sync(),
      openBouquets: () => this.openBouquets(),
    });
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
    this.field = new RidgeField(rules, game, this.objects, this.ridges, this.createRidgeEvents(), () => this.sortObjects());
    this.prizes = new FarmPrizes({
      objects: this.objects,
      ui: this.ui,
      game,
      rules,
      paused: () => this.paused,
      pathGrid: () => this.critters.pathGrid(),
      flyToPanel: (tag, name, x, y, to, kind) => this.flyToPanel(tag, name, x, y, to, kind),
      gainExp: (n, x, y, label, color) => this.gainExp(n, x, y, label, color),
      renderStorages: () => this.storages.render(),
      showTutorial: (id, x, y) => this.tutorial.show(id, x, y),
    });
    this.critters = new FarmCritters({
      rules,
      game,
      ridges: this.ridges,
      objects: this.objects,
      ui: this.ui,
      prizes: this.prizes,
      tutorial: this.tutorial,
      markLayer: this.markLayer,
      gainExp: (n, x, y) => this.gainExp(n, x, y),
      specific: (kind, key, name) => this.specific(kind, key, name),
      waterRidge: (r, free) => this.waterRidge(r, free),
      isDay: () => this.mode === "day",
      isPaused: () => this.paused,
    });

    // ---------------- колодец, ведро, бочки и ящики (farm-storages.ts); уровень и картинку ставит sync
    this.storages = new FarmStorages(rules, game, this.objects, this.ui, {
      mode: () => this.mode,
      paused: () => this.paused,
      setBuyTarget: (key) => this.shop.setBuyTarget(key),
      syncStatues: () => this.shop.syncStatues(),
      sortObjects: () => this.sortObjects(),
    });

    // ---------------- статуи фермы (root/shop/location_N/<вид>): нажать, пока светится, — эффект вида
    for (const [kind, def] of Object.entries(rules.statues ?? {})) {
      const st = new Statue(kind, def, () => this.game.rng.next());
      st.eventMode = "static";
      st.on("pointertap", () => this.tapStatue(st));
      st.on("pointerover", () => this.shop.setBuyTarget(kind));
      this.statues.push(st);
      this.objects.addChild(st);
    }

    // ---------------- часы дня (whether_time_ctrl, farm-clock.ts) и круглые кнопки (start_day: 527; -110, to_town: 193; -110)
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
    this.top.addChild(this.startBtn, this.townBtn);
    this.clock.addTo(this.top);

    // ---------------- сохранение
    this.field.build();
    game.countPlants = (n) => this.field.count(n);
    this.field.restore(game.savedPlants);
    this.field.restoreIdolBranches();
    // veg_name грядки — слот: квест add_vegetation сажает растение на грядку той же семьи (addVegetation).
    // Дерево-идол и ветки в 5-й локации появляются по ходу квестов (flower сажает idol_tree, цепочка меток
    // treemark_2…6 — ветки), а не стоят с начала: иначе сбор плода открыл бы финал (mega_fruit) сразу по
    // прибытии, минуя цепочку отростков. Ранее здесь была предпосадка — предположение по данным, от него
    // отказались (порядок квестов нарушался, проверено прогоном).
    if (!game.savedPlants.length && rules.location === 1) {
      // vegetations_at_start: стартовое растение уже растёт на первой грядке
      rules.start.vegetations.forEach((v, i) => this.ridges[i]?.setPlant(v));
    }
    this.storages.render();
    this.critters.syncHelper();
    this.critters.syncMarks();
    this.unsubscribe = game.onChange(() => this.renderStats());
    this.enterShop();
  }

  // ================================================================ режимы

  private enterShop() {
    this.mode = "shop";
    this.startBtn.visible = true;
    this.townBtn.visible = true;
    this.clock.resetDay();
    for (const r of this.ridges) r.pause();
    this.weatherFx.set("normal");
    this.clock.setWeather("normal");
    this.storages.sync();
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
    this.storages.sync();
    // начало дня (0x411ba3): ведро полное, пауза сброшена; замедление часов снимается (0x42f6b0)
    this.slow = 1;
    this.slowLeft = 0;
    this.prizes.resetCombo();
    this.game.trophyBook.dayStarted(this.ridges.filter((r) => r.plant).length);
    this.storages.startDay();
    const w = rollDayWeather(this.game.day, () => this.game.rng.next());
    this.game.weather = w;
    this.weatherFx.set(w);
    this.clock.setWeather(w);
    for (const rid of this.ridges) {
      rid.resetThirst();
      rid.setDay(true);
      rid.resume();
    }
    this.critters.startDay();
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
    const hit = this.combo.hit(kind, seconds);
    if (!hit) return baseExp;
    // при N > 1 к названию добавляется « xN»
    this.showBonus(`fast_${kind}${hit.suffix}`, x, y, hit.count);
    this.game.trophyBook.fastAction();
    return baseExp * hit.mult;
  }

  /** Окно быстрого действия закрылось, а плод не собран / растение не полито — серия начинается заново (0x49ef20). */
  private windowMissed(kind: "gather" | "pour") {
    this.combo.miss(kind);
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
    this.critters.clearDay();
    // призы лежат до конца дня (exe 0x42f1f0 чистит их список), горн замолкает
    this.prizes.clear();
    this.horn.left = 0;
    // день кончился — у растений жажда сбрасывается, засохшие на вид возвращаются к норме, несобранные плоды пропадают
    for (const r of this.ridges) {
      r.resetThirst();
      r.clearProducts();
    }
    const day = this.game.day;
    this.game.trophyBook.dayEnded();
    // exe 0x42f670: на границе дней BugArriver выбирает новую волну — длинные паузы группы не переносятся
    this.critters.nextDay();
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
    this.clock.setDayMode(this.mode === "day");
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
    this.critters.syncVisibility(this.mode === "day");
    this.storages.syncCursor();
    if (this.mode !== "day") return;
    if (this.endPrompt) return;
    for (const r of this.ridges) r.update(dt);
    this.critters.tickArriver(dt);
    // горн (0x504650): по вредителю в секунду, первый сразу; множитель приза каждого + prize_k горна
    if (this.horn.left > 0 && (this.horn.timer -= dt) <= 0) {
      this.horn.timer = 1;
      this.horn.left -= 1;
      const allowed = this.critters.hornSpecs(this.horn.specs);
      const spec = allowed.length ? allowed[this.game.rng.int(allowed.length)] : undefined;
      const bug = spec ? this.critters.spawnBug(spec) : null;
      if (bug && this.horn.prizeK > 0) bug.prizeMul += this.horn.prizeK;
    }
    this.critters.updateBugs(dt, this.slow);
    this.critters.updateHelper(dt, (r) => this.waterRidge(r, true));
    this.sortObjects();
    this.storages.update(dt);
    for (const st of this.statues) {
      st.update(dt);
      st.cursor = st.active ? "pointer" : "default";
    }
    // часы (0x5057d0): замедление держится max_activete_time секунд, потом снова 1
    if (this.slowLeft > 0 && (this.slowLeft -= dt) <= 0) this.slow = 1;
    const { tick, ended } = this.day.tick(dt);
    // стрелка часов проходит верхнюю половину циферблата за день
    this.clock.setDayFraction(this.day.frac(this.game.dayCur));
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

  private createRidgeEvents(): RidgeEvents {
    return {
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
        this.storages.render();
        this.gainExp(exp, x, y - 10);
        if (water) return;
        this.game.trophyBook.gathered(product);
        const fam = family(product);
        this.specific("product", fam, this.rules.texts.names[fam] ?? fam);
        if (this.game.storageCount() >= this.game.storageMax) this.tutorial.show("first_no_room", x, y);
      },
      // первое засыхание: подсказка с исключением — растение остаётся, указатель — на самом растении
      spareDry: (ridge) => {
        if (!ridge.plant) return false;
        const [cx, cy] = ridge.plantCenter();
        return this.tutorial.show("first_vegetation_dead", cx, cy);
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
    };
  }

  /** Ниже на экране — ближе к зрителю. */
  private sortObjects() {
    const key = (c: Container) => ("depth" in c ? (c.depth as number) : c.y + c.height);
    this.objects.children.sort((a, b) => key(a) - key(b));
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

  /** Условие квеста have_empty_ridge. */
  hasEmptyRidge() {
    return this.field.hasEmpty();
  }

  private tapRidge(r: RidgeView) {
    if (this.paused) return;
    if (this.mode === "shop") {
      // между днями нажатие на пустую грядку — то же, что кнопка «Посадить растение»
      if (r.plant) return;
      if (this.game.cantAffordSeed()) return this.shop.notEnough();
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
        this.storages.render();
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
      this.storages.render();
    }
  }

  // ================================================================ магазин на объектах

  /** Нажатие на светящуюся статую — эффект вида (exe: виртуальный метод +0x20). */
  private tapStatue(st: Statue) {
    if (this.mode !== "day" || this.paused || !(this.game.statues[st.kind] ?? 0)) return;
    if (!st.tap()) return;
    const level = st.level;
    if (!level) return;
    const p = level.params;
    const random = () => this.game.rng.next();
    const cx = st.x + (this.rules.statues?.[st.kind]?.dimensions[0] ?? 0) / 2;
    if (st.kind === "owl") {
      // опыт (0x569750) = ⌊exp · остаток / длина активности⌋ + 1, «+N Опыт» (root/events/@dropped_item_exp)
      const exp = owlExp(p, st.leftAtTap);
      this.gainExp(exp, cx, st.y + 20, fmt(this.rules.texts.events?.dropped_item_exp ?? "+%value% Опыт", { value: exp }));
    } else if (st.kind === "neptun") {
      // Нептун (0x503b00): урон rand(min_damage..max_damage) каждому вредителю, но не насмерть — жизнь не ниже 0.1.
      // prize_k прибавляется к множителю приза вредителя (+0x100)
      const { damage, prizeK } = neptunStrike(p, random);
      if (damage <= 0) return;
      this.critters.neptunHit(damage, prizeK);
    } else if (st.kind === "clock") {
      // часы (0x505730): все вредители фермы замедляются в slow_k раз на max_activete_time секунд (0x5057d0);
      // замедляются их анимации и укусы (0x40f4c8, 0x58e8d0), день идёт как обычно
      const { slow, duration } = clockSlow(p);
      this.slow = slow;
      this.slowLeft = duration;
    } else if (st.kind === "altar") {
      // алтарь (0x4fe7d0): случайный приз из items в точку position + случайный сдвиг в пределах drop_offset
      const drop = altarPrize(p, random);
      if (drop) this.prizes.placePrize(drop.name, drop.x, drop.y, true);
    } else if (st.kind === "horn") {
      // горн (0x504bc0): призвать round(rand(min_bugs..max_bugs)) вредителей из bugs, по одному в секунду
      this.horn = { ...hornSummon(p, random), timer: 0 };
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

  /** Действие квеста add_vegetation: растение name на первую свободную грядку (логика — farm-ridges.ts). */
  addVegetation(name: string) {
    if (!this.field.addVegetation(name)) return false;
    this.afterPurchase();
    return true;
  }

  /** Действие квеста remove_vegetation: убрать все растения name. */
  removeVegetation(name: string) {
    this.field.removeVegetation(name);
    this.afterPurchase();
  }

  removeAllPlants() {
    this.field.removeAll();
    this.afterPurchase();
  }

  /** Ферма снова на экране (после города): обновить магазин и цифры. */
  refresh() {
    this.game.countPlants = (n) => this.field.count(n);
    this.field.sync();
    this.critters.syncHelper();
    this.critters.syncMarks();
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
    this.storages.render();
  }

  /** Автосохранение или запись текущей фермы в ручной слот 1…5 (из меню игры, exe SavedSlots). */
  exportSave() {
    return this.game.serialize(this.field.save());
  }

  persist(slot: number | null = null) {
    return this.game.save(this.field.save(), slot);
  }

  /** Для отладки из консоли. */
  debug() {
    return { mode: this.mode, ridges: this.ridges, game: this.game };
  }
}
