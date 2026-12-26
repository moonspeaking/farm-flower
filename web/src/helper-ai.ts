// Поведение Робина без Pixi: жажда, ускорение по нажатию, выбор задачи (0x459420), путь и полёт,
// удар по вредителю и работа на грядке. Вьюха (bugs.ts) только рисует и проигрывает звуки/анимации.
import { CELL_H, CELL_W, type Cell, cellNear, footprintOf, type PathGrid, startCellOf } from "./pathgrid";
import { type Random, randomInt } from "./rng";
import type { Rules } from "./rules";

export interface HelperRidgeLike {
  base(): [number, number];
  readonly thirsty: boolean;
  readyProduct(): number;
  collect(i: number, byPlayer?: boolean): void;
}

export interface HelperBugLike {
  readonly dead: boolean;
  readonly destroyed: boolean;
  readonly x: number;
  readonly y: number;
  hit(n: number, byHelper?: boolean, hold?: number): void;
}

export type HelperTask<R extends HelperRidgeLike, B extends HelperBugLike> =
  | { kind: "pour" | "product"; ridge: R }
  | { kind: "attack"; bug: B }
  | { kind: "walk"; left: number };

export interface HelperHooks {
  play(anim: "stand" | "move", dx?: number, dy?: number): void;
  showIcon(kind: "attack" | "pour" | "product" | null): void;
}

export interface HelperWorld<R extends HelperRidgeLike, B extends HelperBugLike> {
  bugs: readonly B[];
  ridges: readonly R[];
  grid(): PathGrid;
  water(ridge: R): void;
  storageFree(): boolean;
}

export interface HelperParams {
  readonly def: Rules["helper"];
  readonly difficulty: string;
  readonly random: Random;
  readonly skill: (skill: "helper_pour" | "helper_product" | "helper_attack") => number;
  /** Прибавка умения к скорости полёта для задачи (null — без задачи/прогулка). */
  readonly speedBonus: (kind: "pour" | "product" | "attack" | null) => number;
  /** Прибавка умения к урону (helper_attack). */
  readonly attackBonus: () => number;
}

/** Время буста после нажатия и кулдаун нажатия, с (exe 0x4c8020 / 0x4c8130). */
export const BOOST_TIME = 5;
export const BOOST_COOLDOWN = 15;

export class HelperBrain<R extends HelperRidgeLike = HelperRidgeLike, B extends HelperBugLike = HelperBugLike> {
  x: number;
  y: number;
  private readonly home: [number, number];
  task: HelperTask<R, B> | null = null;
  /** Путь по сетке к цели текущей задачи; клетка цели при построении (для атаки — чтобы перестроить, когда вредитель сдвинулся). */
  path: Cell[] = [];
  private planned: Cell = [0, 0];
  private retry = 0;
  private replan = 0;
  private cooldown = 0;
  /**
   * Жажда Робина (exe: Helper 0x4c7670 обновление, 0x4c87b0 новый срок, 0x4c80b0 «напоить»). Срок — случайное целое
   * round(hunger_min) … round(hunger_max) секунд, на лёгком уровне ×10; хочет пить, когда осталось меньше половины
   * срока; на нуле улетает до конца дня; срок заводится заново каждый день (0x4c75a0) и когда его напоили.
   */
  hungerIn = Infinity;
  hungerTotal = Infinity;
  private away = false;
  /**
   * Ускорение по нажатию (exe 0x4c8020): 5 секунд после нажатия скорость полёта растёт на 0,5 к множителю задачи
   * и удар вдвое сильнее; снова нажать можно, когда с прошлого нажатия прошло больше 15 с и Робин не хочет пить.
   * Начало дня счётчик не сбрасывает — состояние переносится между днями.
   */
  private sinceBoost = 0;

  constructor(home: [number, number], private readonly params: HelperParams) {
    this.home = home;
    this.x = home[0];
    this.y = home[1];
  }

  get boosted(): boolean {
    return this.sinceBoost < BOOST_TIME;
  }

  get canBoost(): boolean {
    return !this.thirsty && !this.away && this.sinceBoost > BOOST_COOLDOWN;
  }

  get gone(): boolean {
    return this.away;
  }

  /** Хочет пить (только на сложном). */
  get thirsty(): boolean {
    return !this.away && this.hungerIn < this.hungerTotal / 2;
  }

  /** Нажатие-ускорение: сбрасывает таймер буста. */
  boost(): void {
    this.sinceBoost = 0;
  }

  private rollHunger(): void {
    const h = this.params.def;
    const lo = Math.round(h.hunger_min);
    const hi = Math.round(h.hunger_max);
    this.hungerTotal = (lo + randomInt(hi - lo + 1, this.params.random)) * (this.params.difficulty === "casual" ? 10 : 1);
    this.hungerIn = this.hungerTotal;
  }

  /** Напоить Робина: жажда начинается заново. true — срок был заведён заново. */
  drink(): boolean {
    if (!this.thirsty) return false;
    this.rollHunger();
    return true;
  }

  /** Каждый день Робин начинает с дома; счётчик нажатий день старта не сбрасывает. */
  startDay(): void {
    this.rest();
    this.cooldown = 0;
    this.away = false;
    this.rollHunger();
  }

  /** Между днями Робин отдыхает у дома. */
  rest(): void {
    this.task = null;
    this.path = [];
    this.retry = 0;
    this.x = this.home[0];
    this.y = this.home[1];
  }

  /** Занятые Робином клетки (0x4545c0): квадрат вокруг следующей путевой точки, без пути — вокруг своей клетки. */
  footprint(radius: number): [number, number, number] {
    return footprintOf(this.x, this.y, this.path, radius);
  }

  /**
   * Кадр Робина. Возвращает true, если в этом кадре Робин улетел (кончилась жажда) — вьюхе пора скрыть индикатор.
   */
  update(dt: number, world: HelperWorld<R, B>, hooks: HelperHooks): boolean {
    if (this.away) return false;
    this.sinceBoost += dt;
    this.hungerIn -= dt;
    if (this.hungerIn <= 0) {
      // не напоили — улетает до конца дня
      this.away = true;
      this.task = null;
      this.path = [];
      hooks.showIcon(null);
      return true;
    }
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.retry -= dt;
    this.replan -= dt;
    const h = this.params.def;
    // exe (0x45a260): задача идёт, пока не «закончена»; когда её нет или она закончилась — выбор цели заново (0x459420)
    const task = this.task;
    if (!task) {
      hooks.showIcon(null);
      if (this.retry > 0) {
        this.playStand(hooks);
        return false;
      }
      this.begin(this.pickTask(world) ?? this.newWalk(world.grid()), world.grid());
      return false;
    }
    if (task.kind === "walk") {
      // прогулка (0x45a5d0 / 0x45a5e0): таймер 1 с, закончена по таймеру или когда путь пройден
      task.left -= dt;
      hooks.showIcon(null);
      this.follow(dt, world.grid, hooks);
      const arrived = !this.path.length;
      if (task.left > 0 && !arrived) return false;
      // нашлось дело — берём; нет — идём к той же точке ещё секунду (таймер снова 1,0) или выбираем новую
      const next = this.pickTask(world);
      if (next) {
        this.begin(next, world.grid());
        return false;
      }
      if (arrived) {
        this.begin(this.newWalk(world.grid()), world.grid());
        return false;
      }
      task.left = 1;
      return false;
    }
    if (task.kind === "attack") {
      const bug = task.bug;
      if (bug.dead || bug.destroyed) {
        this.task = null;
        return false;
      }
      hooks.showIcon("attack");
      const d = Math.hypot(bug.x - this.x, bug.y - 30 - this.y);
      if (d <= h.attack_range * 0.8) {
        // цель в пределах attack_range — стоит и бьёт
        this.path = [];
        this.playStand(hooks, bug.x - this.x, 0);
        if (this.cooldown <= 0) {
          // exe 0x456820: урон = attack · значение(helper_attack), таймер удара каждый раз заново = attack_period
          const damage = h.attack * (this.boosted ? 2 : 1) * (1 + this.params.attackBonus());
          bug.hit(damage, true, h.attack_period + 0.1);
          this.cooldown = h.attack_period;
        }
        return false;
      }
      // вредитель ушёл в другую клетку (или путь кончился) — путь строится заново
      const grid = world.grid();
      const cell = grid.cellOf(bug.x, bug.y);
      if (this.replan <= 0 && (!this.path.length || this.planned[0] !== cell[0] || this.planned[1] !== cell[1])) {
        this.replan = 0.3;
        if (!this.plan(grid, [bug.x, bug.y])) {
          this.task = null;
          this.retry = 0.5;
          return false;
        }
      }
      this.follow(dt, world.grid, hooks);
      return false;
    }
    const r = task.ridge;
    // растение, к которому летит Робин, может одновременно хотеть пить и нести спелые плоды — на месте он делает оба дела сразу
    const canGather = () => r.readyProduct() >= 0 && world.storageFree();
    const valid = r.thirsty || canGather();
    if (!valid) {
      this.task = null;
      return false;
    }
    hooks.showIcon(task.kind);
    this.follow(dt, world.grid, hooks);
    if (this.path.length) return false;
    // пришёл (путь пройден): поливает (0x45a2d0) и собирает все спелые плоды (0x4570a0) за одно прибытие
    if (r.thirsty) world.water(r);
    while (canGather()) r.collect(r.readyProduct(), false);
    this.task = null;
    return false;
  }

  private playStand(hooks: HelperHooks, dx = 0, dy = 1): void {
    hooks.play("stand", dx, dy);
  }

  /** Начинает задачу: строит путь по сетке; если пути нет, задача отбрасывается и выбор повторится через полсекунды. */
  private begin(task: HelperTask<R, B> | null, grid: PathGrid): void {
    this.task = task;
    if (!task) {
      this.path = [];
      this.retry = 0.5;
      return;
    }
    if (task.kind === "walk") return; // путь уже построен в newWalk
    this.path = [];
    const target: [number, number] = task.kind === "attack" ? [task.bug.x, task.bug.y] : task.ridge.base();
    if (!this.plan(grid, target)) {
      this.task = null;
      this.retry = 0.5;
    }
  }

  /** Путь к клетке рядом с целью (0x41a350 ищет свободную клетку в радиусе 3, 0x43b000 строит путь волной). */
  private plan(grid: PathGrid, target: [number, number]): boolean {
    const goal = cellNear(grid, grid.cellOf(target[0], target[1]), 3);
    if (!goal) return false;
    const path = grid.path(startCellOf(grid, this.x, this.y), goal);
    if (!path) return false;
    this.path = path;
    this.planned = grid.cellOf(target[0], target[1]);
    return true;
  }

  /** Скорость полёта: speed × умение скорости задачи (+0,5 при бусте). */
  private speed(): number {
    const kind = this.task?.kind === "pour" || this.task?.kind === "product" || this.task?.kind === "attack" ? this.task.kind : null;
    return this.params.def.speed * (1 + this.params.speedBonus(kind) + (this.boosted ? 0.5 : 0));
  }

  /**
   * Движение по путевым точкам (Helper, 0x4547e0): шаг = speed задачи · dt. В отличие от вредителей, остаток шага
   * переносится. Следующая точка проверяется на проходимость, когда до неё дошла очередь; занята — путь сбрасывается.
   */
  private follow(dt: number, grid: () => PathGrid, hooks: HelperHooks): void {
    if (!this.path.length) return;
    let step = this.speed() * dt;
    const wp = () => [this.path[0][0] * CELL_W, this.path[0][1] * CELL_H] as const;
    let [wx, wy] = wp();
    let d = Math.hypot(wx - this.x, wy - this.y);
    while (d < step) {
      step -= d;
      this.x = wx;
      this.y = wy;
      this.path.shift();
      if (!this.path.length) return;
      if (!grid().walkable(this.path[0][0], this.path[0][1])) {
        this.path = [];
        return;
      }
      [wx, wy] = wp();
      d = Math.hypot(wx - this.x, wy - this.y);
    }
    if (step > 0 && d > 0) {
      this.x += ((wx - this.x) / d) * step;
      this.y += ((wy - this.y) / d) * step;
    }
    hooks.play("move", wx - this.x, wy - this.y);
  }

  /** HelperTargetWalk (0x45a600): случайная ячейка поля, до 20 попыток; путь к ней по сетке, идёт не дольше секунды. */
  private newWalk(grid: PathGrid): { kind: "walk"; left: number } | null {
    for (let i = 0; i < 20; i++) {
      const cx = randomInt(grid.cols, this.params.random);
      const cy = randomInt(grid.rows, this.params.random);
      if (!grid.walkable(cx, cy)) continue;
      const path = grid.path(startCellOf(grid, this.x, this.y), [cx, cy]);
      if (path) {
        this.path = path;
        return { kind: "walk", left: 1 };
      }
    }
    return null;
  }

  /** Вероятность дела (exe, 0x459420): start_skill_prob + per_level_skill_prob × уровень умения; не ограничивается единицей. */
  private chance(skill: "helper_pour" | "helper_product" | "helper_attack"): number {
    const h = this.params.def;
    return h.start_skill_prob + h.per_level_skill_prob * this.params.skill(skill);
  }

  /**
   * Выбор цели по exe (0x459420): для каждого вида дела собирается ближайший кандидат (0 — сбор, 1 — полив, 2 — атака);
   * затем виды с кандидатами идут в этом порядке, и первый, у кого random < вероятность, побеждает.
   */
  private pickTask(world: HelperWorld<R, B>): HelperTask<R, B> | null {
    const dist = (x: number, y: number) => Math.hypot(x - this.x, y - this.y);
    const nearest = <T extends { d: number }>(list: T[]) => list.reduce<T | null>((a, c) => (!a || c.d < a.d ? c : a), null);
    const product: { d: number; task: HelperTask<R, B> }[] = [];
    if (world.storageFree()) {
      for (const r of world.ridges) if (r.readyProduct() >= 0) product.push({ d: dist(...r.base()), task: { kind: "product", ridge: r } });
    }
    const pour: { d: number; task: HelperTask<R, B> }[] = [];
    for (const r of world.ridges) if (r.thirsty) pour.push({ d: dist(...r.base()), task: { kind: "pour", ridge: r } });
    const attack = world.bugs
      .filter((b) => !b.dead && !b.destroyed)
      .map((b) => ({ d: dist(b.x, b.y), task: { kind: "attack", bug: b } as HelperTask<R, B> }));
    const kinds: [{ d: number; task: HelperTask<R, B> } | null, number][] = [
      [nearest(product), this.chance("helper_product")],
      [nearest(pour), this.chance("helper_pour")],
      [nearest(attack), this.chance("helper_attack")],
    ];
    for (const [cand, p] of kinds) if (cand && this.params.random() < p) return cand.task;
    return null;
  }
}
