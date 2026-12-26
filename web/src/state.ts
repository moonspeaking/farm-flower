// Состояние фермы, опыт и умения Айрис, заказы на букеты; сохранение между запусками.
import { newQuestState, type QuestState } from "./quests";
import { Trophies, type TrophyState } from "./trophies";
import { locationRules } from "./rules";
import type { ArriverState } from "./bug-arriver";
import type { Rules } from "./rules";
import { wellOffer } from "./well";
import { Rng } from "./rng";
import { fillOrders as fillOrderBook, orderPrice as priceOfOrder, replaceSold as replaceSoldOrder } from "./bouquet-model";
import { readSaveRaw, writeSaveRaw, type SaveStore } from "./saves";
import { decodeSave, encodeSave, type DecodedSave } from "./save-codec";

export interface PlantSave {
  name: string;
  /** Потеряно жизни от жажды и от укусов вредителей (жизнь — life из XML, умноженная на умение «фермерство»). */
  thirstLost: number;
  damage: number;
  thirstIn: number;
  thirstTotal: number;
  produceIn: number;
  produceTotal: number;
  harvested: number;
  /** Сколько раз растение полили, когда оно хотело пить (рост по счётчику upgrade). */
  pours?: number;
  products: (string | null)[];
}

export type SkillName = "trade" | "farm" | "attack" | "helper_attack" | "helper_pour" | "helper_product";
export const SKILLS: SkillName[] = ["trade", "farm", "attack", "helper_pour", "helper_product", "helper_attack"];

export interface BouquetOrder {
  items: string[];
  placed: (string | null)[];
}

export type Weather = "normal" | "rain" | "sun";

/**
 * Сколько уровней ёмкости есть у фермы с начала: первый (как и бочка воды) бесплатный на всех фермах —
 * в том числе на 3-й, где в XML у него стоит 150; дальше идут подряд уровни с ценой 0.
 */
export function ownedLevels(levels: { price: number }[]) {
  let n = Math.min(1, levels.length);
  while (n < levels.length && levels[n].price === 0) n++;
  return n;
}

/** То, что у каждой фермы своё: вода, ящики, колодец, плоды, грядки, семена, заказы букетов. */
export interface FarmState {
  water: number;
  barrels: number;
  boxes: number;
  well: boolean;
  /** Уровень колодца (exe поле фермы +0x7f0: 0 — нет, каждая покупка +1) и разрешена ли покупка (+0x82c, enable_buy_well). */
  wellLevel?: number;
  wellBuy?: boolean;
  /** Уровень совы фермы (0 — нет); старые сохранения — теперь statues.owl. */
  owlLevel?: number;
  /** Уровни статуй фермы по виду (сова, Нептун, алтарь, горн, часы), 0 — нет. */
  statues?: Record<string, number>;
  /** Продано цветов в букетах (автосборка, exe поле фермы +0x770+0x20). */
  autoSold?: number;
  storage: Record<string, number>;
  boughtRidges: number[];
  plants: (PlantSave | null)[];
  seeds: string[];
  bouquets: { next: number; orders: BouquetOrder[]; done: number };
  /** Длина текущего дня и запас на следующий (у каждой фермы свои, exe +0x50 и +0x4c). */
  dayCur?: number;
  dayNext?: number;
}

/** Что открыто на карте мира (квесты: enable_town / enable_farm). */
export interface WorldState {
  towns: Record<string, boolean>;
  farms: Record<string, boolean>;
}

type Listener = () => void;

/** Сложность игры (exe: difficult, имена casual / hardcore); выбирается при начале новой игры. */
export type Difficulty = "casual" | "hardcore";

/** Параметры создания игры: хранилище и профиль задаёт прикладной слой (game-context.ts). */
export interface GameOptions {
  /** id игрока. */
  profile: string;
  /** Хранилище сохранений. */
  store: SaveStore;
  /** Seed ГПСЧ (по умолчанию случайный). */
  seed?: number;
  /** Часы для штампа сохранения (по умолчанию Date.now). */
  now?: () => number;
}

export class Game {
  day = 1;
  gold: number;
  water: number;
  exp = 0;
  skills: Record<SkillName, number> = { trade: 0, farm: 0, attack: 0, helper_attack: 0, helper_pour: 0, helper_product: 0 };
  /** Убито вредителей по папке спрайтов (snail, pchela…) и собрано плодов по семейству (romashka…). */
  kills: Record<string, number> = {};
  gathered: Record<string, number> = {};
  /** Уровни «особых» умений: атака по виду вредителя и продуктивность вида растения. */
  attackSpecific: Record<string, number> = {};
  productSpecific: Record<string, number> = {};
  /** Куплено бочек и ящиков: первый уровень в XML стоит 0 и есть с начала игры. */
  barrels = 1;
  boxes = 1;
  /**
   * Длина дня фермы, с (exe: при загрузке +0x4c = +0x50 = min_time; когда день кончается — 0x42f1f0 —
   * следующий день берёт запас, а запас растёт на inc_time, но не выше max_time).
   */
  dayCur: number;
  dayNext: number;
  /** Колодец нужно купить (в магазине он полупрозрачен, пока не куплен). */
  well = false;
  /** Уровень колодца: 0 — не куплен, каждая покупка +1 (exe +0x7f0, 0x4333d0). */
  wellLevel = 0;
  /** Покупка и улучшение колодца разрешены (exe +0x82c, по умолчанию да; квест enable_buy_well). */
  wellBuy = true;
  /** Уровни статуй фермы по виду: 0 — нет, покупка или квест add_<вид> — +1 (у совы exe поле +0x24). */
  statues: Record<string, number> = {};
  /** Продано цветов в букетах на этой ферме — по ним растёт уровень автосборки. */
  autoSold = 0;
  get owlLevel() {
    return this.statues.owl ?? 0;
  }
  set owlLevel(v: number) {
    this.statues.owl = v;
  }
  /** Собранные плоды по имени продукта. */
  storage = new Map<string, number>();
  boughtRidges: number[] = [];
  savedPlants: (PlantSave | null)[] = [];
  /** Что продаётся в магазине семян (квесты могут добавлять и убирать растения). */
  seeds: string[];
  /** Квесты хранятся отдельно для каждой локации (в каждой свои квесты); this.quests — текущей. */
  questStates: Record<number, QuestState> = {};
  /** Состояния ферм остальных локаций (текущей — в самом объекте до switchLocation). */
  farms: Record<number, FarmState> = {};
  world: WorldState = { towns: { location_1: true }, farms: { location_1: true } };
  /** Метки квестов общие для всех локаций (например win, found_parrot ставятся в одних, а проверяются в других). */
  marks: string[] = [];
  /** Предметы квестов (ракушки, дубинки…) и сколько их ещё может выпасть из вредителей — общие для локаций. */
  items: Record<string, number> = {};
  bugItems: Record<string, number> = {};
  /** Оружие из квестов (add_weapon: лопата, меч…), сова на ферме (add_owl), медали дракона для комнаты трофеев. */
  weapons: string[] = [];
  /**
   * Робин живёт на всех фермах: в exe указатель помощника лежит в игре (+0x58c, чтение 0x44c1d0, запись 0x44c1f0),
   * а не в состоянии отдельной локации. enable_helper есть только в квесте 1-й фермы, но disable_helper — в экзаменах 2–4.
   */
  helper = false;
  owl = false;
  medals: Record<string, number> = {};
  /** Награды комнаты трофеев: ступень и счётчик к следующей (общие для игрока, exe — в GameHolder). */
  trophies: Record<string, TrophyState> = {};
  /** События наград и показ «Вы получили награду!» (onTrophy ставит игра). */
  readonly trophyBook = new Trophies(this, (name, level) => this.onTrophy?.(name, level));
  onTrophy?: (name: string, level: number) => void;
  /** Волны вредителей по локациям (BugArriver фермы): живут, пока идёт игра, в сохранение не пишутся — как в exe. */
  arrivers: Record<number, ArriverState> = {};
  loc = 1;
  bouquets: { next: number; orders: BouquetOrder[]; done: number } = { next: 0, orders: [], done: 0 };
  tutorial: string[] = [];
  weather: Weather = "normal";
  private listeners: Listener[] = [];

  /** Игрок, чья это игра: сохраняется только в его запись, даже если в меню выбрали другого. */
  readonly profile: string;
  /** Куда пишутся сохранения (порт); в браузере — localStorage, в тестах — память. */
  private readonly store: SaveStore;
  private readonly now: () => number;
  /** Детерминированный ГПСЧ игровых механик (волны, заказы, рост, дроп). */
  readonly rng: Rng;

  constructor(readonly base: Rules, opts: GameOptions) {
    this.store = opts.store;
    this.profile = opts.profile;
    this.now = opts.now ?? Date.now;
    this.rng = new Rng(opts.seed);
    this.gold = base.start.gold;
    this.water = base.start.water;
    this.seeds = [...base.seeds];
    this.dayCur = this.dayNext = base.day_min ?? base.day_time;
    this.questStates[1] = newQuestState(base.quests);
    this.fillOrders();
  }

  /** Правила текущей локации. */
  get rules(): Rules {
    return locationRules(this.base, this.loc);
  }

  /**
   * Сколько ещё нужно предмета по активным заданиям. Нужно для починки старых сохранений:
   * в них задание уже принято, а лимит падения предмета из вредителей (enable_bug_item) потерян.
   * Журналы всех локаций: предметы в инвентаре общие, задание локации 3 (дубинки етти) можно
   * выполнять в локации 4 — там лимит и должен досчитаться.
   * У add_task без count (например, дубинки етти) числа в окне заданий нет, но отдать нужно одну
   * штуку (рядом в XML have_items count="1"), поэтому для починки лимита считаем такую задачу как 1.
   */
  itemNeed(item: string): number {
    let need = 0;
    for (const st of Object.values(this.questStates)) {
      for (const e of Object.values(st?.journal ?? {})) {
        for (const t of e?.tasks ?? []) {
          if (t.item === item) {
            // «поговорить» и подобные задачи без числа к предметам-дропу не относятся, но и не мешают
            need = Math.max(need, (t.count ?? 1) - (this.items[item] ?? 0));
          }
        }
      }
    }
    return Math.max(0, need);
  }

  get quests(): QuestState {
    return (this.questStates[this.loc] ??= newQuestState(this.rules.quests));
  }

  set quests(v: QuestState) {
    this.questStates[this.loc] = v;
  }

  /** Снимок фермы для сохранения (public — нужен save-codec). */
  farmSnapshot(plants = this.savedPlants): FarmState {
    return {
      water: this.water, barrels: this.barrels, boxes: this.boxes, well: this.well, storage: Object.fromEntries(this.storage),
      boughtRidges: this.boughtRidges, plants, seeds: this.seeds, bouquets: this.bouquets,
      dayCur: this.dayCur, dayNext: this.dayNext, wellLevel: this.wellLevel, wellBuy: this.wellBuy, statues: { ...this.statues }, autoSold: this.autoSold,
    };
  }

  private restore(f: FarmState) {
    this.water = f.water;
    // миграция старых сохранений: первый ящик (как и бочка) бесплатный на всех фермах — раньше 3-я ферма стартовала с 0 ящиков,
    // и склад без места не принимал ни одного плода; делаем при каждом входе на ферму, а не только на той, где загрузили сохранение
    this.barrels = Math.max(1, f.barrels);
    this.boxes = Math.max(1, f.boxes);
    this.well = f.well;
    // старые сохранения: колодец куплен — первый уровень
    this.wellLevel = f.wellLevel ?? (f.well ? 1 : 0);
    this.wellBuy = f.wellBuy ?? true;
    this.autoSold = f.autoSold ?? 0;
    this.statues = { ...(f.statues ?? {}) };
    this.storage = new Map(Object.entries(f.storage));
    this.boughtRidges = f.boughtRidges;
    this.savedPlants = f.plants;
    this.seeds = [...(f.seeds ?? [])];
    this.bouquets = f.bouquets;
    const first = this.rules.day_min ?? this.rules.day_time;
    this.dayCur = f.dayCur ?? first;
    this.dayNext = f.dayNext ?? first;
  }

  /** Конец дня: следующий день берёт запас, запас растёт (exe 0x42f1f0). */
  advanceDayLength() {
    const r = this.rules;
    this.dayCur = this.dayNext;
    this.dayNext += r.day_inc ?? 0;
    if (this.dayNext > (r.day_max ?? r.day_time)) this.dayNext = r.day_max ?? r.day_time;
  }

  /** Завершить день: вернуть номер уходящего дня, увеличить day и сдвинуть длину следующего. */
  nextDay(): number {
    const day = this.day;
    this.day += 1;
    this.advanceDayLength();
    return day;
  }

  /** Переход в локацию n: состояние текущей фермы откладывается, подгружается состояние n (или начальное). */
  switchLocation(n: number) {
    if (n === this.loc) return;
    this.farms[this.loc] = this.farmSnapshot();
    this.loc = n;
    const rules = this.rules;
    this.restore(
      this.farms[n] ?? {
        water: this.base.start.water, barrels: ownedLevels(rules.water_storage), boxes: ownedLevels(rules.product_storage), well: false, storage: {}, boughtRidges: [], plants: [],
        seeds: [...rules.seeds], bouquets: { next: 0, orders: [], done: 0 },
      },
    );
    this.fillOrders();
    this.changed();
  }

  /** Подписка на изменения; возвращает функцию отписки (уничтоженная ферма или город не должны получать события). */
  onChange(fn: Listener) {
    this.listeners.push(fn);
    return () => void (this.listeners = this.listeners.filter((l) => l !== fn));
  }

  changed() {
    for (const fn of this.listeners) fn();
  }

  /**
   * Каждая бочка и каждый ящик — отдельный объект, их capacity складываются: покупка уровня прибавляет его вместимость
   * (exe: 0x4445d0 → 0x40f490 для воды, 0x433490 → 0x40f470 для склада). Ферма 1: 8 → 18 → 30 литров, 15 → 35 → 60 плодов.
   */
  get waterMax() {
    return this.rules.water_storage.slice(0, this.barrels).reduce((a, l) => a + l.capacity, 0);
  }

  get storageMax() {
    return this.rules.product_storage.slice(0, this.boxes).reduce((a, l) => a + l.capacity, 0);
  }

  storageCount() {
    let n = 0;
    for (const v of this.storage.values()) n += v;
    return n;
  }

  /** Сколько растений name стоит на грядках текущей фермы (ветка третьей стадии — предмет квеста); задаёт ферма при показе. */
  countPlants: (name: string) => number = () => 0;

  /** Сложность: при выборе (exe 0x44b2e0) снимается метка старой и ставится метка новой — casual / hardcore. */
  difficulty: Difficulty = "casual";

  /** Множители выбранной сложности (difficult в properties.xml). */
  get difficultyRules() {
    return this.rules.difficulty?.[this.difficulty] ?? { bug_life: 1, buy_price: 1, sell_price: 1, exp_k: 1, pour_count: 1 };
  }

  /** Порог опыта уровня: exp_levels × exp_k (exe 0x428070, результат — целое отбрасыванием дробной части). */
  private levelThreshold(i: number) {
    return Math.trunc(this.rules.exp_levels[i] * this.difficultyRules.exp_k);
  }

  /** Метка: поставлена квестом или днём (set_mark_by_day). */
  hasMark(name: string) {
    const day = this.rules.marks_by_day[name];
    if (name === "casual" || name === "hardcore") return this.difficulty === name;
    return this.marks.includes(name) || (day !== undefined && this.day >= day);
  }

  // ---------------------------------------------------------------- опыт и умения

  /** Уровень Айрис: exp_levels из skills.xml — пороги опыта для уровней 2, 3… */
  get level() {
    let l = 1;
    for (let i = 0; i < this.rules.exp_levels.length; i++) if (this.exp >= this.levelThreshold(i)) l++;
    return l;
  }

  /** Опыт на текущем уровне: [накоплено, нужно до следующего]. */
  get levelProgress(): [number, number] {
    const last = this.rules.exp_levels.length - 1;
    const i = this.level - 1;
    const from = i === 0 ? 0 : this.levelThreshold(i - 1);
    const to = this.levelThreshold(Math.min(i, last));
    return [Math.min(this.exp, to) - from, Math.max(1, to - from)];
  }

  get skillPoints() {
    const spent = Object.values(this.skills).reduce((a, b) => a + b, 0);
    return Math.max(0, this.level - 1 - spent);
  }

  /** Сумма добавок key по взятым уровням умения; не больше предела из skill_limits. */
  bonus(skill: SkillName, key: string) {
    const levels = this.rules.skills[skill] ?? [];
    let sum = 0;
    for (let i = 0; i < Math.min(this.skills[skill], levels.length); i++) sum += levels[i][key] ?? 0;
    return Math.min(sum, this.rules.skill_limits[key] ?? Infinity);
  }

  /** Возвращает, сколько уровней набрано. */
  addExp(n: number) {
    const before = this.level;
    this.exp += n;
    this.changed();
    return this.level - before;
  }

  /** Прибавка к скорости плодоношения вида: каждый уровень особого умения даёт new_product_specific. */
  productSpecificBonus(fam: string) {
    const levels = this.rules.skill_events.gather_product ?? [];
    let sum = 0;
    for (let i = 0; i < Math.min(this.productSpecific[fam] ?? 0, levels.length); i++) sum += levels[i].new_product_specific ?? 0;
    return Math.min(sum, this.rules.skill_limits.new_product_specific ?? Infinity);
  }

  /** Прибавка к атаке против вида вредителя (attack_specific за каждый уровень особого умения). */
  attackSpecificBonus(folder: string) {
    const levels = this.rules.skill_events.kill_bugs_specific ?? [];
    let sum = 0;
    for (let i = 0; i < Math.min(this.attackSpecific[folder] ?? 0, levels.length); i++) sum += levels[i].attack_specific ?? 0;
    return Math.min(sum, this.rules.skill_limits.attack_specific ?? Infinity);
  }

  /** Цена продажи с умением «торговля» (sell_goods) и покупки (buy_goods). */
  sellPrice(base: number) {
    // exe 0x4b6058: цена × умение × sell_price сложности + 0,5, целая часть
    return Math.floor(base * (1 + this.bonus("trade", "sell_goods")) * this.difficultyRules.sell_price + 0.5);
  }

  buyPrice(base: number) {
    // бесплатное (сова первого уровня, price="0") остаётся бесплатным
    if (base <= 0) return 0;
    // exe 0x4b5fb8: цена × умение × buy_price сложности + 0,5, целая часть
    return Math.max(1, Math.floor(base * (1 - this.bonus("trade", "buy_goods")) * this.difficultyRules.buy_price + 0.5));
  }

  // ---------------------------------------------------------------- покупки и продажа (магазин фермы)

  /** Цена литра воды. */
  get waterPrice() {
    return this.buyPrice(this.rules.prices.water);
  }

  /** Купить воду (не больше свободного места в бочках и денег): возвращает число купленных литров. */
  buyWater(liters = 1): number {
    const price = this.waterPrice;
    const k = Math.min(liters, this.waterMax - this.water, Math.floor(this.gold / price));
    if (k <= 0) return 0;
    this.gold -= k * price;
    this.water += k;
    return k;
  }

  /** Доступные для покупки семена: до метки shop_vegetation на первой ферме — только стартовые растения. */
  availableSeeds(): string[] {
    return this.loc === 1 && !this.hasMark("shop_vegetation")
      ? this.seeds.filter((seed) => this.rules.start.vegetations.includes(seed))
      : [...this.seeds];
  }

  /** Денег не хватает ни на одно доступное растение. */
  cantAffordSeed(): boolean {
    const prices = this.availableSeeds().map((s) => this.buyPrice(this.rules.vegetations[s]?.price_buy ?? 0));
    return this.gold < Math.min(...prices);
  }

  /** Купить растение name (семя для посадки на грядку). */
  buySeed(name: string): boolean {
    const def = this.rules.vegetations[name];
    if (!def) return false;
    const price = this.buyPrice(def.price_buy);
    if (this.gold < price) return false;
    this.gold -= price;
    return true;
  }

  /** Продать посаженное растение name: возвращает цену продажи (с умением «торговля»). */
  sellPlant(name: string): number {
    const def = this.rules.vegetations[name];
    if (!def) return 0;
    const price = this.sellPrice(def.price_sell);
    this.gold += price;
    return price;
  }

  /** Продать со склада до n штук продукта product: возвращает, сколько продано и сколько монет получено. */
  sellProduct(product: string, n: number): { count: number; earned: number } {
    const have = this.storage.get(product) ?? 0;
    const count = Math.min(Math.max(0, Math.floor(n)), have);
    if (count <= 0) return { count: 0, earned: 0 };
    const unit = this.sellPrice(this.rules.products[product]?.price ?? 0);
    this.storage.set(product, have - count);
    const earned = count * unit;
    this.gold += earned;
    return { count, earned };
  }

  /** Продать букет из места oi: цена, счётчики букетов и автосборки, новый заказ на место проданного; возвращает выручку. */
  sellBouquet(oi: number): number {
    const order = this.bouquets.orders[oi];
    if (!order) return 0;
    const price = this.orderPrice(order);
    this.gold += price;
    this.bouquets.done += 1;
    this.autoSold += order.items.length;
    this.replaceSold(oi);
    return price;
  }

  /** Купить грядку i из rules.ridges_for_sale. */
  buyRidge(i: number): boolean {
    if (i < 0 || i >= this.rules.ridges_for_sale.length || this.boughtRidges.includes(i)) return false;
    const price = this.buyPrice(this.rules.prices.ridge);
    if (this.gold < price) return false;
    this.gold -= price;
    this.boughtRidges.push(i);
    return true;
  }

  /** Следующий уровень ёмкости бочек (barrels) или ящиков (boxes); undefined — уровней больше нет. */
  nextStorage(kind: "barrels" | "boxes") {
    return kind === "barrels" ? this.rules.water_storage[this.barrels] : this.rules.product_storage[this.boxes];
  }

  /** Купить следующий уровень бочек/ящиков с учётом предела из квеста (set_max_barrels / set_max_boxes). */
  buyStorage(kind: "barrels" | "boxes"): boolean {
    const next = this.nextStorage(kind);
    if (!next) return false;
    const owned = kind === "barrels" ? this.barrels : this.boxes;
    const cap = kind === "barrels" ? (this.quests.maxBarrels ?? Infinity) : (this.quests.maxBoxes ?? Infinity);
    if (owned >= cap) return false;
    const price = this.buyPrice(next.price);
    if (this.gold < price) return false;
    this.gold -= price;
    if (kind === "barrels") this.barrels += 1;
    else this.boxes += 1;
    return true;
  }

  /** Можно ли купить/улучшить статую kind: уровень ниже числа уровней и есть метка shop_<вид>_<следующий уровень>. */
  statueCanBuy(kind: string): boolean {
    const levels = this.rules.statues?.[kind]?.levels.length ?? 0;
    const level = this.statues[kind] ?? 0;
    return level < levels && this.hasMark(`shop_${kind}_${level + 1}`);
  }

  /** Следующий уровень статуи (цена и параметры) или undefined. */
  nextStatue(kind: string) {
    if (!this.statueCanBuy(kind)) return undefined;
    return this.rules.statues?.[kind]?.levels[this.statues[kind] ?? 0];
  }

  /** Купить/улучшить статую kind. */
  buyStatue(kind: string): boolean {
    const lv = this.nextStatue(kind);
    if (!lv) return false;
    const price = this.buyPrice(lv.price);
    if (this.gold < price) return false;
    this.gold -= price;
    this.statues[kind] = (this.statues[kind] ?? 0) + 1;
    return true;
  }

  /** Цена следующего колодца по текущему предложению магазина. */
  get wellPrice() {
    const offer = wellOffer(this.rules, this);
    return this.buyPrice(this.rules.well_items?.[offer.name]?.price ?? this.rules.well.price);
  }

  /** Купить/улучшить колодец, если магазин его предлагает и хватает денег. */
  buyWell(): boolean {
    if (!wellOffer(this.rules, this).canBuy) return false;
    const price = this.wellPrice;
    if (this.gold < price) return false;
    this.gold -= price;
    this.wellLevel += 1;
    this.well = true;
    return true;
  }

  // ---------------------------------------------------------------- заказы на букеты

  private bouquetCtx() {
    return { day: this.day, storage: this.storage, random: () => this.rng.next() };
  }

  /** Заполнить пустые места заказов (модель — bouquet-model.ts). */
  fillOrders() {
    fillOrderBook(this.rules, this.bouquets, this.bouquetCtx());
  }

  /** Место проданного заказа: новый заказ или тот же рецепт с пустыми местами. */
  replaceSold(oi: number) {
    replaceSoldOrder(this.rules, this.bouquets, oi, this.bouquetCtx());
  }

  orderPrice(o: BouquetOrder) {
    return priceOfOrder(this.rules, o, (base) => this.sellPrice(base));
  }

  // ---------------------------------------------------------------- сохранение

  /** Состояние ГПСЧ для кодека сохранений. */
  rngState(): number {
    return this.rng.snapshot();
  }

  /**
   * Автосохранение (slot = null — exe поле фермы /slots.dat, пишется само) или ручной слот 1…SAVE_SLOTS
   * (save_game, exe класс SavedSlots). Список слотов читает game-context.slotInfo.
   */
  serialize(plants: (PlantSave | null)[]): string {
    return encodeSave(this, plants, this.now());
  }

  save(plants: (PlantSave | null)[], slot: number | null = null): boolean {
    this.savedPlants = plants;
    return writeSaveRaw(this.store, this.profile, slot, this.serialize(plants));
  }

  /** Загрузка из автосейва/слота или текста файла; ошибка чтения оставляет текущую игру нетронутой. */
  load(slot: number | null = null, file?: string): boolean {
    const raw = file ?? readSaveRaw(this.store, this.profile, slot);
    if (raw === null) return false;
    const decoded = decodeSave(raw, this.base, file !== undefined);
    if (!decoded) return false;
    this.applyDecoded(decoded);
    return true;
  }

  private applyDecoded(d: DecodedSave): void {
    Object.assign(this, {
      day: d.day, gold: d.gold, exp: d.exp, skills: d.skills, kills: d.kills, gathered: d.gathered,
      attackSpecific: d.attackSpecific, productSpecific: d.productSpecific, tutorial: d.tutorial,
      questStates: d.questStates, world: d.world, farms: d.farms, loc: d.loc, marks: d.marks,
      items: d.items, bugItems: d.bugItems, weapons: d.weapons, helper: d.helper, owl: d.legacyOwl,
      medals: d.medals, trophies: d.trophies, difficulty: d.difficulty,
    });
    const nextWaves: [number, number][] = Object.entries(d.nextWaves)
      .map(([location, next]): [number, number] => [Number(location), next])
      .filter(([, next]) => Number.isInteger(next) && next >= 0);
    this.arrivers = Object.fromEntries(nextWaves.map(([location, next]) => [location, { next, groups: [], wait: 0 }]));
    this.rng.restore(d.rngState);
    this.restore(d.farm);
    this.fillOrders();
  }
}
