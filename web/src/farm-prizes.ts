// Призы из вредителей, выпадение предметов и серия ударов на ферме (эффекты и награды).
// Логика вне Pixi-сцены: объекты рисуются в контейнере фермы через host.
import type { Container, Sprite } from "pixi.js";
import { comboDamage } from "./farm-sim";
import { CELL_H, CELL_W, cellNear, type PathGrid } from "./pathgrid";
import { rgb } from "./popfont";
import { rollPrize } from "./prizes";
import { fmt, type Rules } from "./rules";
import type { Game } from "./state";
import { floatPoints, image, toast } from "./ui";

export interface ComboBug {
  x: number;
  y: number;
  hitsComboTarget(lx: number, ly: number): boolean;
  clearComboTarget(): void;
  setComboTarget(): void;
}

export interface FarmPrizesHost {
  readonly objects: Container;
  readonly ui: Container;
  readonly game: Game;
  readonly rules: Rules;
  paused(): boolean;
  pathGrid(): PathGrid;
  flyToPanel(
    tag: "pp" | "pq",
    name: string,
    x: number,
    y: number,
    to: [number, number],
    kind?: "prizes" | "product" | "water",
  ): void;
  gainExp(n: number, x: number, y: number, label?: string, color?: number): void;
  renderStorages(): void;
  showTutorial(id: string, x: number, y: number): void;
}

interface PrizeEntry {
  sprite: Sprite;
  name: string;
}

export class FarmPrizes {
  private readonly entries: PrizeEntry[] = [];
  /** Удар подряд в серии (exe поле фермы +0x708). */
  private hitCombo = 0;
  /** Последний показанный множитель урона серии (exe: HintLayer +0x124): «Урон» повторяется, только когда он меняется. */
  private comboShown = 0;

  constructor(private readonly host: FarmPrizesHost) {}

  /** Конец дня: призы лежат только до конца дня (exe 0x42f1f0 чистит их список). */
  clear() {
    for (const p of this.entries) p.sprite.destroy();
    this.entries.length = 0;
  }

  /** Начало дня сбрасывает серию ударов (0x42f224). */
  resetCombo() {
    this.hitCombo = 0;
  }

  /**
   * Серия ударов (exe 0x430370): попал по вредителю — и по его мишени, если она есть, — счётчик + 1, новая мишень,
   * множитель — damage последней строки combo_set, где ударов подряд ≥ count. Мимо мишени — серия сбрасывается,
   * мишень пропадает, множитель 1.
   *
   * Надпись (слушатель HintLayer 0x565410): только с 3-го удара, цвет RGB(232,102,102), по центру вредителя.
   * Строка одна: «Комбо N»; если множитель изменился с прошлого показа и не равен 1,0 — ещё « Урон xM».
   */
  comboHit(bug: ComboBug, local: { x: number; y: number }): number {
    if (!bug.hitsComboTarget(local.x, local.y)) {
      bug.clearComboTarget();
      this.hitCombo = 0;
      return 1;
    }
    this.hitCombo += 1;
    bug.setComboTarget();
    const mult = comboDamage(this.hitCombo, this.host.rules.combo_set ?? []);
    if (this.hitCombo >= 3) {
      const be = this.host.rules.texts.bonus_events ?? {};
      let text = `${be.combo_hits ?? "Комбо "}${this.hitCombo}`;
      if (mult !== this.comboShown) {
        this.comboShown = mult;
        if (mult !== 1) text += ` ${be.damages ?? "Урон x"}${mult}`;
      }
      toast(this.host.ui, text, bug.x, bug.y - 40, 0.62, rgb(232, 102, 102));
    }
    return mult;
  }

  /** Бросок приза из вредителя по prizes_set фермы (exe 0x431e40). */
  dropPrize(mul: number, force: boolean, x: number, y: number) {
    const { rules, game } = this.host;
    const name = rollPrize(rules.prizes_set ?? [], rules.dropped_items ?? {}, mul, force, game.difficulty, () => game.rng.next());
    if (name) this.placePrize(name, x, y);
  }

  /**
   * Приз на земле: первая проходимая клетка сетки в радиусе 3 от точки (exe 0x428870). Подбирается нажатием по картинке.
   * exact — приз алтаря кладётся ровно в точку (0x4fe7d0 → 0x432890), без поиска клетки.
   */
  placePrize(name: string, x: number, y: number, exact = false) {
    const it = this.host.rules.dropped_items?.[name];
    if (!it) return;
    const sprite = image(`prize_${it.image}`);
    sprite.anchor.set(0.5, 0.8);
    const grid = this.host.pathGrid();
    const near = exact ? null : cellNear(grid, grid.cellOf(x, y), 3);
    const px = near ? near[0] * CELL_W + CELL_W / 2 : x;
    const py = near ? near[1] * CELL_H + CELL_H / 2 : y;
    if (exact) {
      // точка алтаря — левый верхний угол картинки приза: низ приза на нижней ступеньке алтаря
      sprite.anchor.set(0, 0);
      sprite.position.set(Math.max(120, Math.min(800 - sprite.width, px)), Math.min(600 - sprite.height, py));
      // приз лежит на самой статуе — рисуем поверх неё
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
    this.entries.push(entry);
    this.host.objects.addChild(sprite);
    // tutorial/prize: «Иногда из вредителей выпадают различные ценности…» (exe флаг фермы +0x6fc)
    this.host.showTutorial("prize", sprite.x, sprite.y - 40);
  }

  /**
   * Сбор приза (exe 0x566a80): «exp» — опыт, «gold» — золото (в 5-й локации надпись про кристаллы), «water» — вода,
   * но только сколько влезет в бочки. Надпись «+N …» цветом приза (float_string_color).
   */
  private collectPrize(entry: PrizeEntry) {
    if (this.host.paused()) return;
    const { rules, game } = this.host;
    const it = rules.dropped_items?.[entry.name];
    const i = this.entries.indexOf(entry);
    if (!it || i < 0) return;
    this.entries.splice(i, 1);
    const { x, y } = entry.sprite;
    // приз летит к своему счётчику панели (опыт — полоска, золото — монеты, вода — бочки)
    this.host.flyToPanel(
      "pp", it.image, x, y,
      it.kind === "exp" ? [86, 115] : it.kind === "gold" ? [83, 475] : [32, 355],
      it.kind === "water" ? "water" : "prizes",
    );
    entry.sprite.destroy();
    const ev = rules.texts.events ?? {};
    const color = rgb(...it.color);
    if (it.kind === "exp") {
      this.host.gainExp(it.value, x, y - 30, fmt(ev.dropped_item_exp ?? "+%value% Опыт", { value: it.value }), color);
    } else if (it.kind === "gold") {
      game.gold += it.value;
      const key = rules.location === 5 ? "dropped_item_crystal" : "dropped_item_gold";
      floatPoints(this.host.ui, fmt(ev[key] ?? "+%value%", { value: it.value }), x, y - 30, color);
    } else {
      const add = Math.min(it.value, game.waterMax - game.water);
      if (add > 0) {
        game.water += add;
        floatPoints(this.host.ui, fmt(ev.dropped_item_water ?? "+%value% Вода", { value: add }), x, y - 30, color);
      }
    }
    game.changed();
    this.host.renderStorages();
  }

  /** Предмет выпадает, только пока квест разрешил (enable_bug_item count). */
  dropItem(item: string, x: number, y: number) {
    const { game: g, ui } = this.host;
    // старые сохранения: задание уже требует предмет, а лимит падения не сохранился — досчитываем по журналу
    const need = g.itemNeed(item);
    const left = item === "crab_claw" ? need : Math.max(g.bugItems[item] ?? 0, need);
    if (left <= 0) return;
    g.bugItems[item] = left - 1;
    g.items[item] = (g.items[item] ?? 0) + 1;
    const icon = image(`item_${item}`);
    icon.anchor.set(0.5);
    icon.position.set(x, y - 30);
    ui.addChild(icon);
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
    toast(ui, message, x, y - 60);
  }
}
