// Состояние фермы, опыт и умения Айрис, заказы на букеты; сохранение между запусками.
import { newQuestState, type Action, type DialogNode, type Quest, type QuestState } from "./quests";
import { Trophies, type TrophyState } from "./trophies";
import { locationRules } from "./rules";
import { currentProfile, saveKey, SAVE_SLOTS, slotKey } from "./profiles";
import type { ArriverState } from "./bug-arriver";
import type { Rules } from "./rules";
import { wellOffer } from "./well";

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

interface SaveV3 {
  version: 3;
  day: number;
  gold: number;
  exp: number;
  skills: Record<SkillName, number>;
  kills: Record<string, number>;
  gathered: Record<string, number>;
  attackSpecific: Record<string, number>;
  productSpecific: Record<string, number>;
  tutorial: string[];
  loc: number;
  farms: Record<number, FarmState>;
  nextWaves?: Record<number, number>;
  weapons?: string[];
  /** Робин: общий для всех ферм; в старых сохранениях флаг лежал в questStates. */
  helper?: boolean;
  owl?: boolean;
  medals?: Record<string, number>;
  trophies?: Record<string, TrophyState>;
  questStates: Record<number, QuestState>;
  world: WorldState;
  marks?: string[];
  difficulty?: Difficulty;
  items?: Record<string, number>;
  bugItems?: Record<string, number>;
  /** Когда сохранение записано (штамп для строки слота в save_game/load_game; у старых автосейвов нет). */
  savedAt?: number;
}

interface Save {
  version: 2;
  day: number;
  gold: number;
  water: number;
  exp: number;
  skills: Record<SkillName, number>;
  kills: Record<string, number>;
  gathered: Record<string, number>;
  attackSpecific: Record<string, number>;
  productSpecific: Record<string, number>;
  barrels: number;
  boxes: number;
  well: boolean;
  storage: Record<string, number>;
  boughtRidges: number[];
  plants: (PlantSave | null)[];
  seeds: string[];
  quests: QuestState;
  bouquets: { next: number; orders: BouquetOrder[]; done: number };
  tutorial: string[];
}

const KEY = "iris-flower-save-v2";
const KEY3 = "iris-flower-save-v3";
const OPTIONS_KEY = "iris-flower-options";

type Listener = () => void;

/** Сложность игры (exe: difficult, имена casual / hardcore); выбирается при начале новой игры. */
export type Difficulty = "casual" | "hardcore";

export interface Options {
  music: number;
  sound: number;
  warnings: boolean;
  /** Окно с итогами дня после «Закончить День» (в оригинале его нет). */
  dayStats: boolean;
  /** Звёздочки у счётчиков панели, когда значение меняется. */
  sparkles: boolean;
  /** «Широкий экран»: игра растягивается на всё окно, как в оригинале (картинка при этом искажается); выключено — поля 4:3. */
  wide: boolean;
}

export function loadOptions(): Options {
  const def: Options = { music: 0.5, sound: 0.7, warnings: true, dayStats: false, sparkles: false, wide: false };
  try {
    return { ...def, ...(JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? "{}") as Partial<Options>) };
  } catch {
    return def;
  }
}

export function saveOptions(o: Options) {
  try {
    localStorage.setItem(OPTIONS_KEY, JSON.stringify(o));
  } catch {
    // без хранилища настройки просто не запоминаются
  }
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
  readonly profile = currentProfile()?.id ?? "0";

  constructor(readonly base: Rules) {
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

  private snapshot(plants = this.savedPlants): FarmState {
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
    this.farms[this.loc] = this.snapshot();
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

  /**
   * Заказы — 4 места (exe 0x433fc0 при открытии экрана букетов заполняет пустые, 0x434050 — место проданного).
   * Место остаётся пустым (items = []), если букет не собрался: нет нужных цветов на складе.
   */
  fillOrders() {
    const b = this.bouquets;
    while (b.orders.length < 4) b.orders.push({ items: [], placed: [] });
    for (let i = 0; i < 4; i++) {
      if (b.orders[i].items.length) continue;
      const items = this.nextOrderItems();
      if (!items) continue;
      b.orders[i] = { items, placed: items.map(() => null) };
    }
  }

  /**
   * Место проданного заказа (exe 0x434050 → 0x434270): новый заказ ставится, только если он собрался; иначе в exe место
   * не трогают — проданный букет остаётся в нём тем же рецептом, цветы с него снимаются. Пустого конуса не бывает.
   */
  replaceSold(oi: number) {
    const b = this.bouquets;
    const old = b.orders[oi];
    b.orders[oi] = { items: old.items, placed: old.items.map(() => null) };
    const items = this.nextOrderItems();
    if (items) b.orders[oi] = { items, placed: items.map(() => null) };
  }

  /**
   * Следующий заказ (exe 0x434270): сначала bouquet_set по порядку; когда он кончился — случайный букет, а если тот не
   * собрался (или случайных нет) — номер в bouquet_set становится половиной длины списка и заказ берётся оттуда.
   */
  private nextOrderItems(): string[] | null {
    const b = this.bouquets;
    const fixed = this.rules.bouquets ?? [];
    if (b.next >= fixed.length) {
      const items = this.rules.bouquet_random?.entries.length ? this.randomBouquet() : null;
      if (items) return items;
      b.next = fixed.length >> 1;
    }
    if (!fixed.length) return null;
    return [...fixed[b.next++]];
  }

  /**
   * Случайный букет (exe 0x434580). Кандидаты — цветы products, которые сейчас есть на складе. Запись — последняя с day
   * не больше текущего дня. Размер: r = rand · (p3 + p4 + p5); r ≤ p3 — 3 цветка, r ≤ p3 + p4 — 4, иначе 5.
   * Каждый цветок — по весам p_<цветок> среди кандидатов; если кандидатов нет, букет не собирается.
   */
  private randomBouquet(): string[] | null {
    const rs = this.rules.bouquet_random!;
    const avail = new Set(rs.products.filter((p) => (this.storage.get(p) ?? 0) > 0));
    let cur: (typeof rs.entries)[number] | undefined;
    for (const e of rs.entries) {
      if (e.day > this.day) break;
      cur = e;
    }
    if (!cur) return null;
    const [p3, p4, p5] = cur.sizes;
    const r = Math.random() * (p3 + p4 + p5);
    const size = r <= p3 ? 3 : r <= p3 + p4 ? 4 : 5;
    const weights = Object.entries(cur.weights).filter(([p]) => avail.has(p));
    const total = weights.reduce((a, [, w]) => a + w, 0);
    const out: string[] = [];
    for (let i = 0; i < size; i++) {
      let x = Math.random() * total;
      const hit = weights.find(([, w]) => (x <= w ? true : ((x -= w), false)));
      if (!hit) return null;
      out.push(hit[0]);
    }
    return out;
  }

  orderPrice(o: BouquetOrder) {
    const sum = o.items.reduce((a, p) => a + (this.rules.products[p]?.price ?? 0), 0);
    // exe 0x4d1d5d: цена букета ещё умножается на price_k его размера (4 цветка — 1.15, 5 — 1.25)
    const k = this.rules.bouquet_sizes?.[String(o.items.length)]?.price_k ?? 1;
    return this.sellPrice(sum * this.rules.bouquet_price_k * k);
  }

  // ---------------------------------------------------------------- сохранение

  /**
   * Автосохранение (slot = null — exe поле фермы /slots.dat, пишется само) или ручной слот 1…SAVE_SLOTS
   * (save_game, exe класс SavedSlots). Список слотов читает Game.slotInfo.
   */
  serialize(plants: (PlantSave | null)[]): string {
    const data: SaveV3 = {
      version: 3, day: this.day, gold: this.gold, exp: this.exp, skills: this.skills,
      kills: this.kills, gathered: this.gathered, attackSpecific: this.attackSpecific, productSpecific: this.productSpecific,
      tutorial: this.tutorial, loc: this.loc, farms: { ...this.farms, [this.loc]: this.snapshot(plants) },
      nextWaves: Object.fromEntries(Object.entries(this.arrivers).map(([location, wave]) => [location, wave.next])),
      questStates: this.questStates, world: this.world, marks: this.marks, items: this.items, bugItems: this.bugItems,
      weapons: this.weapons, helper: this.helper, owl: this.owl, medals: this.medals, trophies: this.trophies, difficulty: this.difficulty,
      savedAt: Date.now(),
    };
    return JSON.stringify(data);
  }

  save(plants: (PlantSave | null)[], slot: number | null = null): boolean {
    this.savedPlants = plants;
    try {
      const key = slot === null ? saveKey(KEY3, this.profile) : slotKey(KEY3, this.profile, slot);
      localStorage.setItem(key, this.serialize(plants));
      return true;
    } catch {
      return false;
    }
  }

  /** Есть ли сохранение у текущего игрока. */
  static hasSave() {
    const id = currentProfile()?.id;
    if (!id) return false;
    try {
      return (localStorage.getItem(saveKey(KEY3, id)) ?? localStorage.getItem(saveKey(KEY, id))) !== null;
    } catch {
      return false;
    }
  }

  static hasManualSave() {
    for (let slot = 1; slot <= SAVE_SLOTS; slot++) {
      if (Game.slotInfo(slot)) return true;
    }
    return false;
  }

  /** Строка слота для списка (save_game/load_game): день, сложность и время записи; null — слот пуст. */
  static slotInfo(slot: number | null): { day: number; difficulty: Difficulty; at: number } | null {
    const id = currentProfile()?.id;
    if (!id) return null;
    try {
      const raw = slot === null
        ? localStorage.getItem(saveKey(KEY3, id)) ?? localStorage.getItem(saveKey(KEY, id))
        : localStorage.getItem(slotKey(KEY3, id, slot));
      if (raw === null) return null;
      const s = JSON.parse(raw) as SaveV3 | Save;
      if (!Number.isFinite(s.day)) return null;
      if (s.version === 2 && slot === null) return { day: s.day, difficulty: "casual", at: 0 };
      if (s.version !== 3) return null;
      return { day: s.day, difficulty: s.difficulty ?? "casual", at: s.savedAt ?? 0 };
    } catch {
      return null;
    }
  }

  /** Ошибка чтения оставляет текущую игру и сохранение нетронутыми. */
  static fromSave(rules: Rules, slot: number | null = null): Game | null {
    const game = new Game(rules);
    return game.load(slot) ? game : null;
  }

  load(slot: number | null = null, file?: string): boolean {
    try {
      const raw3 = file ?? (slot === null ? localStorage.getItem(saveKey(KEY3, this.profile)) : localStorage.getItem(slotKey(KEY3, this.profile, slot)));
      if (raw3 !== null) {
        const s = JSON.parse(raw3) as SaveV3;
        if (s.version !== 3 || !Number.isFinite(s.day) || !Number.isFinite(s.gold)) return false;
        if (s.loc !== 1 && !Object.hasOwn(this.base.locations, s.loc)) return false;
        const farm = s.farms[s.loc];
        if (!Array.isArray(farm?.plants) || !Array.isArray(farm.boughtRidges)) return false;
        if (file !== undefined && (!Array.isArray(s.tutorial) || !s.skills || !s.world?.towns || !s.world.farms ||
          !s.questStates || !Number.isFinite(s.exp) || !Array.isArray(farm.seeds) ||
          !farm.storage || !Array.isArray(farm.bouquets?.orders))) return false;
        Object.assign(this, {
          day: s.day, gold: s.gold, exp: s.exp, skills: s.skills, kills: s.kills, gathered: s.gathered,
          attackSpecific: s.attackSpecific, productSpecific: s.productSpecific, tutorial: s.tutorial,
          questStates: s.questStates, world: s.world, farms: s.farms, loc: s.loc, marks: s.marks ?? [], items: s.items ?? {}, bugItems: s.bugItems ?? {},
          weapons: s.weapons ?? [],
          helper: !!s.helper,
          owl: !!s.owl, medals: s.medals ?? {}, trophies: s.trophies ?? {}, difficulty: s.difficulty ?? "casual",
        });
        this.arrivers = Object.fromEntries(Object.entries(s.nextWaves ?? {})
          .filter(([, next]) => Number.isInteger(next) && next >= 0)
          .map(([location, next]) => [location, { next, groups: [], wait: 0 }]));
        this.migrateLegacy();
        this.restoreQuestProgress();
        this.restore(farm);
        // сохранения до уровней совы: add_owl ставил только флаг owl — сова первой фермы первого уровня
        if (this.owl && this.loc === 1 && !this.statues.owl) this.statues.owl = 1;
        this.fillOrders();
        return true;
      }
      if (slot !== null) return false; // в ручных слотах сохранений старого формата нет
      // сохранение первой версии (одна ферма)
      const raw = localStorage.getItem(saveKey(KEY, this.profile));
      const s = raw ? (JSON.parse(raw) as Save) : null;
      if (s?.version !== 2) return false;
      Object.assign(this, {
        day: s.day, gold: s.gold, water: s.water, exp: s.exp, skills: s.skills, kills: s.kills, gathered: s.gathered,
        attackSpecific: s.attackSpecific, productSpecific: s.productSpecific, barrels: s.barrels, boxes: s.boxes, well: !!s.well,
        boughtRidges: s.boughtRidges, savedPlants: s.plants, seeds: s.seeds, bouquets: s.bouquets, tutorial: s.tutorial,
        loc: 1, questStates: { 1: s.quests }, marks: [], items: {}, bugItems: {}, helper: false,
      });
      this.migrateLegacy();
      this.restoreQuestProgress();
      this.storage = new Map(Object.entries(s.storage));
      this.fillOrders();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Переносит поля старых сохранений в общие поля Game и чистит легаси-мусор (одно место для всех версий):
   * метки/предметы/Робин хранились в состоянии каждой локации, семена могли лежать списком «a; b»,
   * уровень совы — в owlLevel, первый ящик на 3-й ферме — 0, remove_items с «;» оставлял мусорный ключ.
   */
  private migrateLegacy() {
    let oldHelper = false;
    for (const q of Object.values(this.questStates)) {
      for (const m of q.marks ?? []) if (!this.marks.includes(m)) this.marks.push(m);
      for (const [k, v] of Object.entries(q.items ?? {})) this.items[k] = Math.max(this.items[k] ?? 0, v);
      for (const [k, v] of Object.entries(q.bugItems ?? {})) this.bugItems[k] = Math.max(this.bugItems[k] ?? 0, v);
      if (q.helper) oldHelper = true;
      delete q.marks;
      delete q.items;
      delete q.bugItems;
      delete q.helper;
      delete q.unlocks;
    }
    if (oldHelper) this.helper = true;
    for (const k of Object.keys(this.items)) if (k.includes(";")) delete this.items[k];
    const normalizeSeeds = (list: string[] | undefined) => [...new Set((list ?? []).flatMap((s) => s.split(";").map((x) => x.trim())).filter(Boolean))]
      .filter((s) => this.base.vegetations[s]);
    this.seeds = normalizeSeeds(this.seeds);
    for (const f of Object.values(this.farms)) {
      if (!f) continue;
      if (Array.isArray(f.seeds)) f.seeds = normalizeSeeds(f.seeds);
      f.barrels = Math.max(1, f.barrels ?? 1);
      f.boxes = Math.max(1, f.boxes ?? 1);
      if (f.owlLevel && !f.statues?.owl) f.statues = { ...(f.statues ?? {}), owl: f.owlLevel };
      delete f.owlLevel;
    }
    if (this.boxes < 1) this.boxes = 1;
  }

  /** Блоки действий квеста подряд: прямые действия частей и действия ответов (в порядке обхода XML). */
  private questActionBlocks(q: Quest): Action[][] {
    const blocks: Action[][] = [];
    const walk = (nodes: DialogNode[]) => {
      for (const node of nodes) {
        for (const ans of node.answers ?? []) {
          blocks.push(ans.actions);
          walk(ans.dialog);
        }
      }
    };
    for (const sq of Object.values(q.sub_quests)) {
      blocks.push(sq.actions);
      walk(sq.dialog);
    }
    return blocks;
  }

  /**
   * Чинит старые сохранения по самим правилам квестов вместо захардкоженных ID:
   * 1) если квест уже принят (в enabled есть часть, которую включает блок с add_quest/add_task), восстанавливает
   *    запись журнала, недостающие задачи и их count, а также потерянный set_pests_key из этого блока;
   * 2) досчитывает лимиты падения bugItems по всем задачам журнала: сколько ещё нужно по заданию, столько и может
   *    выпасть (иначе при потерянном лимите предметы из вредителей перестают падать).
   */
  private restoreQuestProgress() {
    for (const [locKey, state] of Object.entries(this.questStates)) {
      if (!state?.enabled) continue;
      const n = Number(locKey);
      if (!Number.isFinite(n)) continue;
      if (n !== 1 && !this.base.locations[String(n)]) continue;
      const locName = `location_${n}`;
      const quests = n === 1 ? this.base.quests : this.base.locations[String(n)].quests;
      for (const [questName, quest] of Object.entries(quests)) {
        const enabled = state.enabled[questName] ?? [];
        if (!enabled.length) continue;
        let setup: Action[] | null = null;
        for (const block of this.questActionBlocks(quest)) {
          const enables = block.some((a) =>
            (a.type === "enable_sub_quest" || a.type === "next_sub_quest" || a.type === "open_next_sub_quest") &&
            enabled.includes(a.name));
          if (!enables) continue;
          const journalActs = block.some((a) =>
            (a.type === "add_quest" || a.type === "add_task" || a.type === "add_task_count") &&
            a.quest_name === questName && (a.location || locName) === locName);
          if (journalActs) setup = block;
        }
        if (!setup) continue;
        for (const a of setup) {
          if (a.type === "set_pests_key" && !state.pestsKey && a.key) state.pestsKey = a.key;
        }
        const addQuest = setup.find((a) => a.type === "add_quest" && a.quest_name === questName && (a.location || locName) === locName);
        const tasks = setup.filter((a): a is Extract<Action, { type: "add_task" | "add_task_count" }> =>
          (a.type === "add_task" || a.type === "add_task_count") && a.quest_name === questName && (a.location || locName) === locName);
        if (!addQuest || addQuest.type !== "add_quest") continue;
        state.journal ??= {};
        let entry = state.journal[`${locName}/${questName}`];
        if (!entry) {
          entry = { person: addQuest.person, location: locName, quest: questName, tasks: [] };
          state.journal[`${locName}/${questName}`] = entry;
        } else if (!Array.isArray(entry.tasks)) {
          entry.tasks = [];
        }
        for (const a of tasks) {
          const count = a.type === "add_task_count" ? Number(a.count) : undefined;
          const task = entry.tasks.find((t) => t.item === a.item);
          if (task) {
            if (count === undefined) delete task.count;
            else task.count = count;
          } else {
            entry.tasks.push(count === undefined ? { item: a.item } : { item: a.item, count });
          }
        }
      }
    }
    // предметы, которые падают из вредителей (bugs[*].items)
    const drops = new Set<string>();
    for (const bug of Object.values(this.base.bugs)) {
      for (const it of String(bug.items ?? "").split(";")) {
        const name = it.trim();
        if (name) drops.add(name);
      }
    }
    for (const state of Object.values(this.questStates)) {
      for (const entry of Object.values(state?.journal ?? {})) {
        for (const task of entry?.tasks ?? []) {
          if (!drops.has(task.item)) continue;
          const need = Math.max(0, (task.count ?? 1) - (this.items[task.item] ?? 0));
          this.bugItems[task.item] = Math.max(this.bugItems[task.item] ?? 0, need);
        }
      }
    }
  }

  /** Новая игра текущего игрока: его сохранение стирается. */
  static clearSave() {
    const id = currentProfile()?.id;
    if (!id) return;
    try {
      localStorage.removeItem(saveKey(KEY, id));
      localStorage.removeItem(saveKey(KEY3, id));
    } catch {
      // нечего удалять
    }
  }
}
