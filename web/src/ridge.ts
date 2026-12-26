// Грядка и растение на ней: отрисовка и ввод, а правила роста/жажды/плодов — в модели plant.ts без Pixi.
// Числа — из правил оригинала; допущения помечены.
import { Container, Rectangle, Sprite, Texture } from "pixi.js";
import { context2d } from "./canvas";
import { IconRow } from "./effects";
import { CACTUS_WATER, PlantSim, type PlantEnv, type PlantHooks } from "./plant";
import type { Place, Rules, Vegetation } from "./rules";
import type { Game, PlantSave } from "./state";
import { image, tex } from "./ui";

const silhouettes = new Map<string, Texture>();

/**
 * Красный силуэт растения (0x44cbb0): у каждого пикселя остаётся альфа, цвет — 0xff0000. Он ложится поверх растения
 * с прозрачностью, растущей по мере того, как кончается вода, и трава «желтеет и сохнет».
 */
function silhouette(name: string) {
  let t = silhouettes.get(name);
  if (!t) {
    const src = tex(name);
    const cv = document.createElement("canvas");
    cv.width = src.width;
    cv.height = src.height;
    const g = context2d(cv);
    g.drawImage(src.source.resource as CanvasImageSource, 0, 0);
    g.globalCompositeOperation = "source-in";
    g.fillStyle = "#ff0000";
    g.fillRect(0, 0, cv.width, cv.height);
    t = Texture.from(cv);
    silhouettes.set(name, t);
  }
  return t;
}

const alphaMasks = new Map<string, { w: number; h: number; a: Uint8Array }>();

/**
 * Область нажатия по непрозрачным пикселям картинки (с запасом в pad px): у больших растений (ананас 133 × 106, 206 × 185) прямоугольник
 * спрайта в основном прозрачный, и растение, нарисованное спереди, перехватывало клик по плоду растения за ним.
 */
function alphaHit(name: string, pad = 3) {
  let m = alphaMasks.get(name);
  if (!m) {
    const src = tex(name);
    const cv = document.createElement("canvas");
    cv.width = src.width;
    cv.height = src.height;
    const g = context2d(cv, { willReadFrequently: true });
    g.drawImage(src.source.resource as CanvasImageSource, 0, 0);
    const d = g.getImageData(0, 0, cv.width, cv.height).data;
    const a = new Uint8Array(cv.width * cv.height);
    for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] > 24 ? 1 : 0;
    m = { w: cv.width, h: cv.height, a };
    alphaMasks.set(name, m);
  }
  const { w, h, a } = m;
  return {
    contains(x: number, y: number) {
      const px = Math.floor(x);
      const py = Math.floor(y);
      if (px < -pad || py < -pad || px >= w + pad || py >= h + pad) return false;
      for (let yy = Math.max(0, py - pad); yy <= Math.min(h - 1, py + pad); yy++) {
        for (let xx = Math.max(0, px - pad); xx <= Math.min(w - 1, px + pad); xx++) if (a[yy * w + xx]) return true;
      }
      return false;
    },
  };
}

export interface RidgeEvents {
  /** Нажатие по лунке или растению (ферма решает, что делать). */
  tap(ridge: RidgeView): void;
  /** Может ли игрок сам собирать плоды (enable_manual_work). */
  manual(): boolean;
  /** Курсор над лункой или растением. */
  hover(ridge: RidgeView): void;
  say(text: string, x: number, y: number): void;
  /** Плод собран в корзину (из любого источника: игрок или Робин). */
  harvested(ridge: RidgeView, product: string, x: number, y: number, ripeFor: number, byPlayer: boolean): void;
  /** Растение должно засохнуть: true — в первый раз делается исключение (first_vegetation_dead), оно остаётся с полным запасом воды. */
  spareDry(ridge: RidgeView): boolean;
  /** Окно быстрого сбора (плод ждёт дольше секунды) или быстрого полива (растение хочет пить дольше секунды) закрылось без действия. */
  windowMissed(kind: "gather" | "pour"): void;
  /** Растение погибло или вернулось на предыдущую стадию. */
  died(ridge: RidgeView, reason: "thirst" | "eaten"): void;
  /** Растение ушло на следующую стадию. */
  grew(ridge: RidgeView): void;
  /** Растение захотело пить (появились капли). */
  hungry(ridge: RidgeView): void;
  /** На растении созрел плод. */
  appeared(ridge: RidgeView, x: number, y: number): void;
}

/** Семейство растения/продукта: romashka_2 → romashka, p_rose_3 → rose. */
export const family = (name: string) => name.replace(/^p_/, "").replace(/_\d+$/, "");

export class RidgeView extends Container {
  private sim: PlantSim | null = null;
  /** Модель растения (без Pixi); null — грядка пуста. */
  get plant(): PlantSim | null {
    return this.sim;
  }

  readonly ground: Sprite;
  private readonly plantLayer = new Container();
  private readonly fx = new Container();
  private readonly drops = new IconRow("drop", 10);
  private readonly lives = new IconRow("flower", 3, 0, 1);
  private plantView: Sprite | null = null;
  private dry: Sprite | null = null;
  private productViews: (Sprite | null)[] = [];
  /** Точка опоры растения — центр лунки (в её координатах). */
  readonly anchorPoint: [number, number];

  /** Глубина для сортировки на ферме — нижний край грядки: вредитель, стоящий ниже, рисуется поверх и принимает удары. */
  get depth() {
    return this.y + this.place.dimensions[1];
  }

  constructor(
    readonly place: Place,
    private readonly rules: Rules,
    private readonly game: Game,
    private readonly events: RidgeEvents,
  ) {
    super();
    const [x, y] = place.position;
    const [w, h] = place.dimensions;
    this.position.set(x, y);
    // точка грядки в exe (0x439b60 / 0x439bf0) — position + dimensions / 2 целочисленным делением: к ней идут Робин и вредители
    this.anchorPoint = [Math.trunc(w / 2), Math.trunc(h / 2)];
    this.ground = image("ridge");
    // картинка грядки (64×44) крупнее места (47×35) и ставится от его левого верхнего угла: земля уходит правее и ниже точки опоры
    this.ground.anchor.set(0.5);
    this.ground.position.set(Math.trunc(this.ground.width / 2), Math.trunc(this.ground.height / 2));
    this.ground.eventMode = "static";
    this.ground.cursor = "default";
    // грядки дерева-идола и веток нарисованы самим растением
    if (place.plain) this.ground.visible = false;
    this.ground.on("pointertap", () => this.events.tap(this));
    this.ground.on("pointerover", () => this.events.hover(this));
    this.addChild(this.ground, this.plantLayer, this.fx, this.drops, this.lives);
    // progresses/center_offset: капли жажды — у основания (0; −10), цветочки жизни — над растением (0; −110)
    const p = rules.progresses;
    this.drops.position.set(this.anchorPoint[0] + p.vegetation_hunger.offset[0], this.anchorPoint[1] + p.vegetation_hunger.offset[1]);
    this.lives.position.set(this.anchorPoint[0] + p.attack_vegetation.offset[0], this.anchorPoint[1] + p.attack_vegetation.offset[1]);
  }

  private day = false;

  /**
   * Курсоры зависят от режима: в течение дня над жаждущим растением и его грядкой — бочка («полив»), иначе обычный;
   * между днями пустая грядка — монетки («купить»), растение — обычный.
   */
  setDay(day: boolean) {
    this.day = day;
    this.updateCursors();
  }

  private updateCursors() {
    const planted = !!this.sim;
    // бочка днём — только над растением, которому нужен полив
    const pour = this.day && this.thirsty;
    this.ground.cursor = pour ? "pour" : this.day || planted ? "default" : "buy";
    if (this.sim && this.plantView) {
      this.plantView.cursor = pour ? "pour" : "default";
      if (this.isRoot(this.sim.def)) this.plantView.eventMode = pour ? "static" : "none";
    }
  }

  private isRoot(def: Vegetation) {
    return this.place.plain && def.nodes.length === 0;
  }

  // ---------------------------------------------------------------- растение

  /** Множители и ГПСЧ для модели растения из текущих правил, погоды и умений. */
  private plantEnv(): PlantEnv {
    const g = this.game;
    const r = this.rules;
    return {
      lifeMul: 1 + g.bonus("farm", "vegetation_life"),
      hungerK: (r.weather[g.weather]?.hungry ?? 1) * (1 + g.bonus("farm", "hungry")),
      produceK: (name) => (r.weather[g.weather]?.product ?? 1) * (1 - g.bonus("farm", "new_product")) * (1 - g.productSpecificBonus(family(name))),
      random: () => g.rng.next(),
    };
  }

  private hooks(): PlantHooks {
    return {
      windowMissed: (kind) => this.events.windowMissed(kind),
      spareDry: () => this.events.spareDry(this),
      hungry: () => {
        this.events.hungry(this);
        this.updateCursors();
      },
      grew: () => {
        this.renderPlant();
        this.events.grew(this);
      },
      appeared: (node, product) => {
        this.showProduct(node, product);
        const [x, y] = this.productPoint(node);
        this.events.appeared(this, x, y);
      },
      died: (reason) => {
        this.eatenFor = 0;
        if (this.sim?.alive) this.renderPlant();
        else {
          this.sim = null;
          this.clearPlantVisuals();
          this.updateCursors();
          this.drops.set(0);
          this.lives.set(0);
        }
        this.events.died(this, reason);
      },
    };
  }

  setPlant(name: string, save?: PlantSave) {
    this.clearPlant();
    const def = this.rules.vegetations[name];
    if (!def) return;
    this.sim = new PlantSim(name, this.rules, this.plantEnv(), save, this.hooks());
    this.renderPlant();
  }

  /** Пересобирает спрайты растения и его плодов по текущей модели (вход, смена стадии, возврат после укуса). */
  private renderPlant() {
    const sim = this.sim;
    if (!sim) return;
    this.clearPlantVisuals();
    const name = sim.name;
    const def = sim.def;
    const root = this.isRoot(def);
    const view = image(name);
    // image_offset из XML — сдвиг картинки растения от точки опоры
    view.position.set(this.anchorPoint[0] + def.image_offset[0], this.anchorPoint[1] + def.image_offset[1]);
    view.eventMode = "static";
    // У корня отростка почти прозрачная картинка: нажимать для полива нужно по области вокруг капель.
    view.hitArea = root ? new Rectangle(-24, -18, 48, 48) : alphaHit(name, 2);
    view.on("pointertap", () => this.events.tap(this));
    view.on("pointerover", () => this.events.hover(this));
    this.plantLayer.addChild(view);
    // капли жажды — у основания растения: у высоких растений (поздние стадии, ананас, кактус) основание лежит заметно ниже точки опоры
    // (у romashka_3 — на 35 px), и капли на стандартном смещении висели над самим растением
    const hungerOffset = this.rules.progresses.vegetation_hunger.offset;
    // смещение (0; −10) в данных — центр ряда капель, а не нижний край: картинка капли 20 × 34, ряд центрируется по этой точке (exe 0x425860)
    const base = this.anchorPoint[1] + hungerOffset[1] + tex("drop").height / 2;
    const bottom = view.y + view.height;
    this.drops.y = root ? base : Math.max(base, bottom - 10);
    const dry = new Sprite(silhouette(name));
    dry.eventMode = "none";
    dry.alpha = 0;
    // силуэт — отдельный спрайт поверх растения (Sprite в Pixi v8 не контейнер для addChild)
    dry.position.copyFrom(view.position);
    this.plantLayer.addChild(dry);
    this.plantView = view;
    this.dry = dry;
    this.productViews = sim.products.map(() => null);
    this.productViews.forEach((_, i) => {
      const product = sim.products[i];
      if (product) this.showProduct(i, product);
    });
    this.updateRows();
    this.updateCursors();
  }

  /** Уничтожает спрайты растения и плодов (модель не трогает). */
  private clearPlantVisuals() {
    for (const s of this.productViews) s?.destroy();
    this.productViews = [];
    this.plantView?.destroy();
    this.dry?.destroy();
    this.plantView = null;
    this.dry = null;
  }

  clearPlant() {
    this.eatenFor = 0;
    if (!this.sim) return;
    this.sim = null;
    this.clearPlantVisuals();
    this.updateCursors();
    this.drops.set(0);
    this.lives.set(0);
  }

  savePlant(): PlantSave | null {
    return this.sim?.save() ?? null;
  }

  /** Начало и конец дня: время жизни без воды выбирается заново (с погодой нового дня); растение снова обычного цвета. */
  resetThirst() {
    if (!this.sim) return;
    this.sim.resetThirst();
    this.updateRows();
    this.updateCursors();
  }

  /** Конец дня: несобранные плоды пропадают, таймер появления следующего заводится заново. */
  clearProducts() {
    if (!this.sim) return;
    for (const v of this.productViews) v?.destroy();
    this.productViews = this.sim.products.map(() => null);
    this.sim.clearProducts();
  }

  /** Полив днём: true, если растение хотело пить. */
  water(): boolean {
    const sim = this.sim;
    if (!sim?.thirsty) return false;
    const ok = sim.water();
    this.updateRows();
    this.updateCursors();
    return ok;
  }

  /** Состояние жажды для бонусов полива: сколько секунд растение хочет пить и сколько секунд жизни у него осталось. */
  thirstInfo() {
    return this.sim ? this.sim.thirstInfo() : { seconds: 0, left: Infinity };
  }

  get thirsty() {
    return !!this.sim && this.sim.thirsty;
  }

  /** Точка опоры растения в координатах фермы. */
  base(): [number, number] {
    return [this.x + this.anchorPoint[0], this.y + this.anchorPoint[1]];
  }

  /** Центр картинки растения в координатах фермы (подсказка о первом засыхании). */
  plantCenter(): [number, number] {
    const v = this.plantView;
    if (!v) return this.base();
    return [this.x + v.x + v.width / 2, this.y + v.y + v.height / 2];
  }

  /** Сколько ещё показывать здоровье: цветочки видны, пока вредитель ест растение, и пропадают, когда он перестал. */
  private eatenFor = 0;

  /** Укус вредителя: attack из XML снимает жизнь растения. true — растение съедено. */
  bite(n: number): boolean {
    const sim = this.sim;
    if (!sim) return false;
    this.eatenFor = 0.3;
    const dead = sim.bite(n);
    if (!dead) this.updateRows();
    return dead;
  }

  /** Номер узла с созревшим плодом или -1. */
  readyProduct() {
    return this.sim?.readyProduct() ?? -1;
  }

  collect(i: number, byPlayer = true) {
    const sim = this.sim;
    const name = sim?.products[i];
    const view = this.plantView;
    if (!sim || !view || !name) return;
    const g = this.game;
    const ripeFor = sim.ripeFor[i];
    // вода кактуса (bonuses="add_water") — отдельный узел, независимый от плодов: вместо плода в ящик в бочку уходит вода, место в ящиках не нужно
    const water = this.rules.products[name]?.bonuses === "add_water";
    if (water) g.water = Math.min(g.waterMax, g.water + CACTUS_WATER);
    else if (g.storageCount() >= g.storageMax) {
      const at = { x: this.x + this.anchorPoint[0], y: this.y - 20 };
      return this.events.say(this.rules.texts.events.no_room ?? "Хранилище заполнено", at.x, at.y);
    } else g.storage.set(name, (g.storage.get(name) ?? 0) + 1);
    const at = { x: this.x + view.x + sim.def.nodes[i][0], y: this.y + view.y + sim.def.nodes[i][1] - 20 };
    this.productViews[i]?.destroy();
    this.productViews[i] = null;
    sim.takeProduct(i);
    g.changed();
    this.events.harvested(this, name, at.x, at.y, ripeFor, byPlayer);
  }

  /** Точка узла с плодом в координатах фермы. */
  private productPoint(node: number): [number, number] {
    const sim = this.sim;
    const view = this.plantView;
    if (!sim || !view) return this.base();
    return [this.x + view.x + sim.def.nodes[node][0], this.y + view.y + sim.def.nodes[node][1]];
  }

  private showProduct(i: number, name: string) {
    const sim = this.sim;
    const view = this.plantView;
    if (!sim || !view) return;
    const s = image(name);
    const [nx, ny] = sim.def.nodes[i];
    const [ox, oy] = this.rules.products[name]?.offset ?? [0, 0];
    // узел — от левого верхнего угла картинки растения, offset продукта — от узла
    s.position.set(view.x + nx + ox, view.y + ny + oy);
    s.eventMode = "static";
    s.hitArea = alphaHit(name, 4);
    s.cursor = "gather_product";
    s.on("pointertap", (e) => {
      e.stopPropagation();
      if (!this.events.manual()) return;
      this.collect(i);
    });
    this.fx.addChildAt(s, 0);
    this.productViews[i] = s;
  }

  // ---------------------------------------------------------------- такт (только днём)

  update(dt: number) {
    if (!this.sim) return;
    this.sim.update(dt);
    this.eatenFor = Math.max(0, this.eatenFor - dt);
    if (!this.sim) return;
    this.updateRows();
  }

  /**
   * Капли — остаток времени жизни без воды (0x425860): одна капля = T0/10 секунд, их становится меньше, а последняя уменьшается;
   * показаны, пока растение хочет пить. Растение краснеет с альфой 3·(0,25 − T/T0) (0x44ea20): с последней четверти времени.
   * Цветочки — остаток жизни при укусах.
   */
  private updateRows() {
    const sim = this.sim;
    if (!sim || !this.dry) return;
    const max = sim.maxLife;
    if (sim.thirsty) this.drops.setValue(sim.thirstIn, sim.thirstTotal / 10);
    else this.drops.set(0);
    this.dry.alpha = Math.max(0, Math.min(1, 3 * (0.25 - sim.thirstIn / sim.thirstTotal)));
    // цветочки жизни — тот же ряд, что у капель (exe 0x425860): один цветочек = жизнь / max, а если жизни не больше max — ровно 1; последний уменьшается на долю остатка
    if (this.eatenFor > 0 && sim.damage > 0) this.lives.setValue(Math.max(0, max - sim.damage), max > this.lives.max ? max / this.lives.max : 1);
    else this.lives.set(0);
  }

  /** Перерыв между днями: капли и таймеры стоят. */
  pause() {
    this.drops.visible = false;
    this.lives.visible = false;
  }

  resume() {
    this.updateRows();
  }
}
