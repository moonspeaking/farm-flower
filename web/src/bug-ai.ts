// Навигация и поведение вредителя без Pixi: выбор цели, путь по сетке (0x4b2620, 0x4b23d0),
// движение по путевым точкам (0x4b2a10) и поедание растения (0x4b2a16).
import { CELL_H, CELL_W, type Cell, type PathGrid, pathToPlant, startCellOf, wanderPath } from "./pathgrid";
import { type Random, randomInt } from "./rng";

/** Растение, на которое может напасть вредитель (RidgeView подходит по структуре). */
export interface BugTargetLike {
  readonly plant: { readonly def: { readonly can_attack?: boolean } } | null;
  readonly place: { position: [number, number]; dimensions: [number, number] };
  base(): [number, number];
  bite(n: number): boolean;
}

export interface BugMoveResult {
  x: number;
  y: number;
  /** Направление для анимации «move» (как в exe: вектор на следующую точку после шага). */
  dx: number;
  dy: number;
  /** Путь перекрыт (купили грядку, встал объект) — цель сброшена. */
  blocked: boolean;
  /** Дошёл до растения-цели и начал есть. */
  reached: boolean;
  /** Был ли шаг по пути (для анимации «move», даже если вектор обнулился на точке). */
  moved: boolean;
}

export interface EatResult {
  /** Направление на растение для анимации «eat». */
  headTo: number;
  /** Прошёл полный проход анимации поедания — звук укуса. */
  biteSound: boolean;
  /** Растение погибло от укуса — цель сброшена. */
  killed: boolean;
}

export class BugBrain<T extends BugTargetLike = BugTargetLike> {
  target: T | null = null;
  /** Путь по клеткам сетки (exe: список путевых точек +0x14) и цель пути; атакует, когда путь пройден. */
  path: Cell[] = [];
  goal: [number, number] = [0, 0];
  attacking = false;
  eatTimer = 0;
  retry = 0;

  /** Сбросить цель, если растение с грядки исчезло. */
  validateTarget(): void {
    if (this.target && !this.target.plant) {
      this.target = null;
      this.attacking = false;
    }
  }

  /**
   * Выбор цели (0x4b2620): случайное растение, путь до клетки рядом с ним; без цели — блуждание (0x4b23d0).
   * can_attack="false" (ростки веток и дерево-идол) мишенью не выбирается: иначе финальный цветок съедали сразу.
   */
  chooseTarget(x: number, y: number, ridges: readonly T[], grid: PathGrid, random: Random): void {
    const from = startCellOf(grid, x, y);
    const all = ridges.filter((r) => r.plant && r.plant.def.can_attack !== false);
    if (all.length) {
      const target = all[randomInt(all.length, random)];
      const [w, h] = target.place.dimensions;
      const found = pathToPlant(grid, from, [target.place.position[0] + w / 2, target.place.position[1] + h / 2], [w, h]);
      if (found) {
        this.target = target;
        this.path = found.path;
        this.goal = [found.goal[0] * CELL_W, found.goal[1] * CELL_H];
        return;
      }
      this.retry = 0.5;
    } else if (!this.path.length) {
      const wandering = wanderPath(grid, from, random);
      if (wandering) this.path = wandering;
      else this.retry = 0.5;
    }
  }

  /** Движение по путевым точкам (0x4b2a10): точка засчитывается, когда до неё остаётся меньше шага. */
  follow(x: number, y: number, speed: number, dt: number, grid: PathGrid): BugMoveResult {
    const still = { x, y, dx: 0, dy: 0, blocked: false, reached: false, moved: false };
    if (!this.path.length) return still;
    const step = speed * dt;
    if (!grid.walkable(this.path[0][0], this.path[0][1])) {
      // путь перекрыт (купили грядку, встал объект) — цель сбрасывается, путь строится заново
      this.path = [];
      this.target = null;
      this.attacking = false;
      return { ...still, blocked: true };
    }
    const wp = () => [this.path[0][0] * CELL_W, this.path[0][1] * CELL_H] as const;
    let [wx, wy] = wp();
    let d = Math.hypot(wx - x, wy - y);
    if (step <= 0) return { x, y, dx: wx - x, dy: wy - y, blocked: false, reached: false, moved: true };
    while (d < step) {
      x = wx;
      y = wy;
      this.path.shift();
      if (!this.path.length) {
        if (this.target) {
          [x, y] = this.goal;
          this.attacking = true;
          return { x, y, dx: 0, dy: 0, blocked: false, reached: true, moved: false };
        }
        return { x, y, dx: 0, dy: 0, blocked: false, reached: false, moved: false };
      }
      [wx, wy] = wp();
      d = Math.hypot(wx - x, wy - y);
    }
    const nx = x + ((wx - x) / d) * step;
    const ny = y + ((wy - y) / d) * step;
    return { x: nx, y: ny, dx: wx - nx, dy: wy - ny, blocked: false, reached: false, moved: true };
  }

  /**
   * Кадр поедания (0x4b2a16): каждый кадр растение теряет attack·dt жизни — урон идёт непрерывно, без заживления.
   * Вызывать при this.attacking && this.target.
   */
  eat(target: T, x: number, dt: number, period: number, attack: number): EatResult {
    const [tx] = target.base();
    this.eatTimer += dt;
    let biteSound = false;
    if (this.eatTimer >= period) {
      this.eatTimer -= period;
      biteSound = true;
    }
    const killed = target.bite(attack * dt);
    if (killed) {
      this.target = null;
      this.attacking = false;
    }
    return { headTo: tx - x || 1, biteSound, killed };
  }
}
