// Модель растения на грядке без Pixi: жажда, рост, плоды, жизнь и укусы.
// Числа и правила — из vegetation в rules.json и exe (0x44e520, 0x44e350, 0x44eec0, 0x42eed0).
import type { Vegetation, Rules } from "./rules";
import type { PlantSave } from "./state";
import type { Random } from "./rng";

/** Сколько литров даёт капля воды кактуса (по памяти игрока — 3; в exe одно применение бонуса кладёт 1 единицу воды). */
export const CACTUS_WATER = 3;

/** Внешние множители и ГПСЧ, которые растение берёт из правил, погоды и умений. */
export interface PlantEnv {
  /** 1 + умение «фермерство» (vegetation_life): множитель запаса жизни. */
  lifeMul: number;
  /** Погодный hungry × (1 + умение «фермерство» hungry): множитель времени без воды. */
  hungerK: number;
  /** Множитель задержки плода для растения name (погода product × умения new_product/new_product_specific). */
  produceK(name: string): number;
  random: Random;
}

export interface PlantHooks {
  /** Окно быстрого сбора/полива закрылось без действия. */
  windowMissed(kind: "gather" | "pour"): void;
  /** Первое засыхание: true — прощается, растение остаётся с полным запасом воды. */
  spareDry(): boolean;
  /** Растение захотело пить. */
  hungry(): void;
  /** Растение перешло на следующую стадию (name/def уже новые). */
  grew(): void;
  /** В узле node созрел плод product. */
  appeared(node: number, product: string): void;
  /** Растение погибло (alive = false) или вернулось на предыдущую стадию (name/def уже новые). */
  died(reason: "thirst" | "eaten"): void;
}

export class PlantSim implements PlantSave {
  name: string;
  def: Vegetation;
  thirstLost = 0;
  damage = 0;
  thirstIn: number;
  thirstTotal: number;
  produceIn: number;
  produceTotal: number;
  harvested = 0;
  pours = 0;
  products: (string | null)[];
  /** Сколько секунд плод в узле уже созрел (для бонуса «Быстрый Сбор»). */
  ripeFor: number[];
  /** false — растение погибло без стадии отката (clearPlant). */
  alive = true;

  constructor(
    name: string,
    private readonly rules: Rules,
    private readonly env: PlantEnv,
    save?: PlantSave,
    private readonly hooks?: PlantHooks,
  ) {
    this.name = name;
    this.def = rules.vegetations[name];
    const thirstTotal = this.nextThirst();
    const produceTotal = this.nextProduce(name);
    this.thirstTotal = thirstTotal;
    this.thirstIn = thirstTotal;
    this.produceTotal = produceTotal;
    this.produceIn = produceTotal;
    this.products = save?.products ? [...save.products] : this.def.nodes.map(() => null);
    // плоды из сохранения считаются давно созревшими
    this.ripeFor = this.products.map(() => Infinity);
    if (save) {
      this.thirstLost = save.thirstLost;
      this.damage = save.damage;
      this.thirstIn = save.thirstIn;
      this.thirstTotal = save.thirstTotal;
      this.produceIn = save.produceIn;
      this.produceTotal = save.produceTotal;
      this.harvested = save.harvested;
      this.pours = save.pours ?? 0;
    }
  }

  /** Запас жизни: life из XML и умение «фермерство» (vegetation_life). */
  get maxLife(): number {
    return (this.def.life ?? 1) * this.env.lifeMul;
  }

  /** Пить хочется, когда осталось меньше половины срока. */
  get thirsty(): boolean {
    return this.thirstIn < this.thirstTotal / 2;
  }

  /** Состояние жажды для бонусов полива: сколько секунд уже хочет пить и сколько секунд жизни осталось. */
  thirstInfo(): { seconds: number; left: number } {
    if (!this.thirsty) return { seconds: 0, left: Infinity };
    // seconds — сколько уже хочет пить; left — сколько осталось жить (в exe «Экономный Полив» сравнивает именно его с 3,0)
    return { seconds: this.thirstTotal / 2 - this.thirstIn, left: this.thirstIn };
  }

  /**
   * Сколько секунд растение проживёт без полива (Vegetation::update, 0x44e520): целые границы
   * round(hunger_min·Kw·Kh) … round(hunger_max·Kw·Kh), внутри — равномерно.
   */
  private nextThirst(): number {
    const lo = Math.round(this.def.hunger_min * this.env.hungerK);
    const hi = Math.round(this.def.hunger_max * this.env.hungerK);
    return lo + this.env.random() * (hi - lo);
  }

  /**
   * Задержка до нового плода (0x44e350): целые границы round(min_product_delay·K) … round(max_product_delay·K),
   * K — погода product × (1 − new_product) × (1 − new_product_specific_<семейство>).
   */
  private nextProduce(name: string): number {
    const lo = Math.round(this.def.min_product_delay * this.env.produceK(name));
    const hi = Math.round(this.def.max_product_delay * this.env.produceK(name));
    return lo + this.env.random() * (hi - lo);
  }

  /** Начало и конец дня: время жизни без воды выбирается заново (с погодой нового дня). */
  resetThirst(): void {
    this.thirstTotal = this.nextThirst();
    this.thirstIn = this.thirstTotal;
  }

  /** Конец дня: несобранные плоды пропадают, таймер появления следующего заводится заново. */
  clearProducts(): void {
    this.products = this.products.map(() => null);
    this.ripeFor = this.ripeFor.map(() => Infinity);
    this.produceTotal = this.nextProduce(this.name);
    this.produceIn = this.produceTotal;
  }

  /** Новая стадия растения с нуля (как setPlant в exe): таймеры и урон свежие. */
  private become(name: string): void {
    const def = this.rules.vegetations[name];
    if (!def) return;
    this.name = name;
    this.def = def;
    this.damage = 0;
    this.pours = 0;
    this.thirstTotal = this.nextThirst();
    this.thirstIn = this.thirstTotal;
    this.produceTotal = this.nextProduce(name);
    this.produceIn = this.produceTotal;
    this.products = def.nodes.map(() => null);
    this.ripeFor = def.nodes.map(() => Infinity);
    this.thirstLost = 0;
    this.harvested = 0;
  }

  /**
   * Полив днём: true, если растение хотело пить. Каждый полив жаждущего уменьшает счётчик роста
   * (в начале равен upgrade); на нуле растение переходит в upgrade_to_vegetation (0x44eec0).
   */
  water(): boolean {
    if (!this.alive || !this.thirsty) return false;
    this.thirstTotal = this.nextThirst();
    this.thirstIn = this.thirstTotal;
    this.pours = (this.pours ?? 0) + 1;
    const next = this.def.upgrade_to_vegetation;
    if (next && this.def.upgrade > 0 && this.pours >= this.def.upgrade && this.rules.vegetations[next]) {
      const keep = { thirstIn: this.thirstIn, thirstTotal: this.thirstTotal, thirstLost: this.thirstLost, harvested: this.harvested };
      // несобранные плоды переходят на новую стадию (на тех же узлах, где они есть), а не пропадают при смене картинки
      const ripe = this.products.map((n, i) => ({ n, f: this.ripeFor[i] }));
      this.become(next);
      Object.assign(this, keep);
      ripe.forEach(({ n, f }, i) => {
        if (!n || i >= this.products.length) return;
        this.products[i] = n;
        this.ripeFor[i] = f;
      });
      this.hooks?.grew();
    }
    return true;
  }

  /** Укус вредителя: true — растение съедено. */
  bite(n: number): boolean {
    if (!this.alive) return false;
    this.damage += n;
    if (this.damage >= this.maxLife) return this.die("eaten");
    return false;
  }

  private die(reason: "thirst" | "eaten"): boolean {
    const previous = this.def.degrade_to_vegetation;
    if (previous && this.rules.vegetations[previous]) this.become(previous);
    else this.alive = false;
    this.hooks?.died(reason);
    return true;
  }

  /** Номер узла с созревшим плодом или -1. */
  readyProduct(): number {
    return this.alive ? this.products.findIndex((s) => s !== null) : -1;
  }

  /** Забрать плод из узла (после проверки места на складе): true, если плод был. */
  takeProduct(i: number): boolean {
    if (this.products[i] === null || this.products[i] === undefined) return false;
    this.products[i] = null;
    this.harvested += 1;
    return true;
  }

  /** Такт днём: таймеры жажды/плодов, окна быстрых действий, голод и гибель. */
  update(dt: number): void {
    if (!this.alive) return;
    this.products.forEach((s, i) => {
      if (!s) return;
      const was = this.ripeFor[i];
      this.ripeFor[i] += dt;
      if (was < 1 && this.ripeFor[i] >= 1) this.hooks?.windowMissed("gather");
    });
    // таймер жизни без воды идёт всегда; плоды растут независимо от жажды (0x44e520)
    const wasThirsty = this.thirsty;
    const wasWaiting = wasThirsty ? this.thirstTotal / 2 - this.thirstIn : 0;
    this.thirstIn -= dt;
    if (wasThirsty && wasWaiting < 1 && this.thirstTotal / 2 - this.thirstIn >= 1) this.hooks?.windowMissed("pour");
    if (!wasThirsty && this.thirsty) this.hooks?.hungry();
    if (this.thirstIn <= 0) {
      if (this.hooks?.spareDry()) {
        this.resetThirst();
        return;
      }
      this.die("thirst");
      return;
    }
    if (this.alive && this.products.includes(null)) {
      this.produceIn -= dt;
      if (this.produceIn <= 0 && this.spawnProduct()) {
        this.produceTotal = this.nextProduce(this.name);
        this.produceIn = this.produceTotal;
      }
    }
  }

  private spawnProduct(): boolean {
    // узел выбирается случайно среди свободных (exe 0x42eed0, равномерно)
    const frees = this.products.flatMap((s, i) => (s === null ? [i] : []));
    if (!frees.length) return false;
    const free = frees[Math.floor(this.env.random() * frees.length)];
    // плод по вероятностям probability из XML: список узла, если он свой (капля воды кактуса), иначе общий список растения
    const list = this.def.node_products?.[free];
    const names = list ? list.map((x) => x.product) : this.def.products;
    const probs = list ? list.map((x) => x.probability) : this.def.probabilities;
    if (!names.length) return false;
    const total = probs.reduce((a, b) => a + b, 0);
    let r = this.env.random() * total;
    let k = 0;
    while (k < names.length - 1 && (r -= probs[k]) > 0) k++;
    this.products[free] = names[k];
    this.ripeFor[free] = 0;
    this.hooks?.appeared(free, names[k]);
    return true;
  }

  /** Состояние для сохранения (как PlantSave). */
  save(): PlantSave {
    return {
      name: this.name,
      thirstLost: this.thirstLost,
      damage: this.damage,
      thirstIn: this.thirstIn,
      thirstTotal: this.thirstTotal,
      produceIn: this.produceIn,
      produceTotal: this.produceTotal,
      harvested: this.harvested,
      pours: this.pours,
      products: [...this.products],
    };
  }
}
