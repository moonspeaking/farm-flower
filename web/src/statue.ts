// Статуи фермы «Цветка Стихий» (root/shop/location_N/<вид>): сова, Нептун, алтарь, горн, часы.
// Логика состояний — в statue-model.ts; здесь отрисовка и ввод (exe: общий класс 0x4fa680 / 0x4fb590 / 0x4fcad0).
import { Container, Sprite } from "pixi.js";
import type { StatueDef } from "./rules";
import { defaultRandom, type Random } from "./rng";
import { StatueModel } from "./statue-model";
import { tex } from "./ui";

export class Statue extends Container {
  private readonly sprite = new Sprite();
  private readonly model: StatueModel;

  /** Ключ порядка рисования на ферме — нижний край статуи. */
  get depth() {
    return this.y + this.def.dimensions[1];
  }

  constructor(readonly kind: string, private readonly def: StatueDef, random: Random = defaultRandom) {
    super();
    this.model = new StatueModel(kind === "owl", random);
    this.addChild(this.sprite);
    this.position.set(...def.position);
    this.hitArea = { contains: (x: number, y: number) => x >= 0 && y >= 0 && x < def.dimensions[0] && y < def.dimensions[1] };
  }

  /** Свойства текущего уровня (null — статуи нет). */
  get level() {
    return this.model.level;
  }

  /** Доля оставшейся активности на момент нажатия (сова считает по ней опыт). */
  get leftAtTap() {
    return this.model.leftAtTap;
  }

  /** Уровень 1…N (0 — статуи нет). Новый уровень начинает с покоя. */
  setLevel(level: number) {
    const lv = level > 0 ? this.def.levels[level - 1] ?? null : null;
    this.model.setLevel(lv);
    if (!lv) return;
    this.sprite.position.set(...lv.offset);
    this.sprite.texture = tex(lv.images.stand);
  }

  /** Полупрозрачная статуя уровня level — пока её можно купить. */
  showGhost(level: number) {
    const d = this.def.levels[level - 1];
    if (!d) return;
    this.sprite.texture = tex(d.images.stand);
    this.sprite.position.set(...d.offset);
  }

  /** Кадр автомата; картинка меняется при смене состояния. */
  update(dt: number) {
    const before = this.model.state;
    const state = this.model.update(dt);
    const lv = this.model.level;
    if (lv && state !== before) this.sprite.texture = tex(lv.images[state]);
  }

  get active() {
    return this.model.active;
  }

  /** Нажатие: только в активности — анимация «action». true — эффект срабатывает. */
  tap(): boolean {
    if (!this.model.tap()) return false;
    const lv = this.model.level;
    if (lv) this.sprite.texture = tex(lv.images.action);
    return true;
  }
}
