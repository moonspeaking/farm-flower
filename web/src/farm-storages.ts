// Колодец, ведро, бочки и ящики фермы: отрисовка уровней, наполнение и сбор воды.
// Расчёты — в well.ts и farm-sim.ts (WellControl); здесь Pixi-объекты и реакции на клики.
import type { Container, Sprite } from "pixi.js";
import { audio } from "./audio";
import { WellControl } from "./farm-sim";
import { Filled, spread } from "./filled";
import type { Rules, StorageLevel, WellDef } from "./rules";
import type { Game } from "./state";
import { image, tex, toast } from "./ui";
import { wellDef, wellImage, wellName, wellOffer } from "./well";

export interface FarmStoragesHost {
  mode(): "shop" | "day";
  paused(): boolean;
  setBuyTarget(key: string): void;
  syncStatues(): void;
  sortObjects(): void;
}

export class FarmStorages {
  readonly well: Sprite;
  private pail: Filled;
  /** Картинки, из которых собрано текущее ведро (меняются с уровнем колодца). */
  private pailKey = "";
  private readonly barrels: Filled[] = [];
  private readonly boxes: Filled[] = [];
  private readonly wellCtrl = new WellControl();

  constructor(
    private readonly rules: Rules,
    private readonly game: Game,
    private readonly objects: Container,
    private readonly ui: Container,
    private readonly host: FarmStoragesHost,
  ) {
    // колодец и ведро (location_1.xml: well_00, well_pail_00); уровень и картинку ставит sync
    const w = wellDef(rules, game);
    this.well = image("well");
    this.well.eventMode = "static";
    this.well.cursor = "default"; // «pour» включает syncCursor
    this.well.on("pointertap", () => this.tapWell());
    this.well.on("pointerover", () => host.setBuyTarget("well"));
    // вода в ведре — тот же Filled, что у бочки: картинка воды опускается на pail_height при пустом ведре (0x40d110)
    this.pail = this.makePail(w);
    // где стоит ведро — game_screen/well_ctrl/<ведро>; ставит placePail
    objects.addChild(this.well, this.pail);
  }

  /** Кадр таймера: ведро наполняется, пауза после нажатия убывает. */
  update(dt: number) {
    const w = wellDef(this.rules, this.game);
    this.wellCtrl.update(dt, w);
    this.pail.level = this.wellCtrl.frac(w);
  }

  /** Начало дня (0x411ba3): ведро полное, пауза сброшена. */
  startDay() {
    const w = wellDef(this.rules, this.game);
    this.wellCtrl.startDay(w);
    this.pail.level = this.wellCtrl.frac(w);
  }

  /** Курсор с бочкой над колодцем и ведром — только днём и пока в ведре есть вода. */
  syncCursor() {
    const w = wellDef(this.rules, this.game);
    const cursor = this.host.mode() === "day" && this.game.well && this.wellCtrl.liters(w) > 0 ? "pour" : "default";
    this.well.cursor = cursor;
    this.pail.cursor = cursor;
  }

  private tapWell() {
    if (!this.game.well) return toast(this.ui, "Колодец нужно купить");
    if (this.host.mode() !== "day" || this.host.paused()) return;
    const w = wellDef(this.rules, this.game);
    const room = this.game.waterMax - this.game.water;
    const n = this.wellCtrl.take(w, room);
    if (n <= 0) return room <= 0 ? toast(this.ui, "Бочки полны") : undefined;
    this.game.water += n;
    this.pail.level = 0;
    audio.play("well_use");
    this.game.changed();
    this.render();
    toast(this.ui, `+${n} л`, this.pail.x + 30, this.pail.y - 10);
  }

  /** Перерисовать бочки и ящики по уровням, затем колодец, статуи и порядок отрисовки. */
  render() {
    const place = (list: Filled[], levels: StorageLevel[], owned: number, base: string, content: string, mask: string) => {
      while (list.length < owned) {
        const lv = levels[list.length];
        // у бочек локации свои картинки (barrel_01 / _04 / _05 по resource.xml)
        const [b, c, m] = lv.images ?? [base, content, mask];
        const f = new Filled(b, c, m, lv.progress_height);
        f.position.set(lv.position[0], lv.position[1]);
        list.push(f);
        this.objects.addChild(f);
      }
    };
    place(this.barrels, this.rules.water_storage, this.game.barrels, "barrel", "barrel_water", "barrel_mask");
    place(this.boxes, this.rules.product_storage, this.game.boxes, this.rules.box_image, this.rules.box_content_image, this.rules.box_mask_image);
    // запас делится между ёмкостями по порядку (в exe — равными долями)
    if (this.barrels.length) spread(this.barrels, this.game.waterMax ? this.game.water / this.game.waterMax : 0);
    if (this.boxes.length) spread(this.boxes, this.game.storageMax ? this.game.storageCount() / this.game.storageMax : 0);
    this.sync();
    this.host.syncStatues();
    this.host.sortObjects();
  }

  /**
   * Колодец виден, только когда куплен; между днями (после первого заработка) он показан полупрозрачным с предложением купить,
   * в течение дня непроданного колодца нет.
   */
  sync() {
    const owned = this.game.well;
    const w = wellDef(this.rules, this.game);
    const name = owned ? wellName(this.rules, this.game) : wellOffer(this.rules, this.game).name;
    const img = w.image === undefined ? wellImage(this.rules, name) : w.image;
    if (img) this.well.texture = tex(img);
    this.well.position.set(w.position[0] + w.image_offset[0], w.position[1] + w.image_offset[1]);
    // exe 0x475c10: приоритет динамического препятствия = position.y + draw_priority_offset (у колодца 1-й фермы 30)
    Object.assign(this.well, { depth: w.position[1] + (w.draw_priority_offset ?? 0) });
    // ведро своё у каждого уровня (у 2–5-й локаций оно и есть фонтан / родник / акведук) — пересобираем при смене
    const key = (w.pail_images ?? []).join();
    if (key !== this.pailKey) {
      const old = this.pail;
      this.pail = this.makePail(w);
      this.pail.level = old.level;
      this.objects.addChildAt(this.pail, this.objects.getChildIndex(old));
      old.destroy({ children: true });
    }
    const shown = owned || (this.host.mode() === "shop" && this.game.hasMark("shop_well"));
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
    return p;
  }

  /** Ведро стоит в game_screen/well_ctrl/<ведро>; приоритет — его y + 50 (WellControl::DrawPriority, exe 0x58a5e0). */
  private placePail(w: WellDef) {
    if (w.pail_pos) this.pail.position.set(...w.pail_pos);
    else this.pail.position.set(w.pail.position[0] - 10, w.pail.position[1] - 30);
    this.pail.sortKey = this.pail.y + 50;
  }
}
