// Модели фермы без Pixi: часы дня и ведро колодца. Вынесены из Farm, проверяются headless-тестами.

export interface WellDefLike {
  fill_time: number;
  water_capacity: number;
  delay: number;
}

/** Ведро колодца (exe WellControl 0x4afac0): наполняется до fill_time, после нажатия — пауза delay. */
export class WellControl {
  /** Наполнение ведра в секундах: 0 … fill_time. */
  progress = 0;
  /** Оставшаяся пауза перед следующим наполнением. */
  cooldown = 0;

  /** Начало дня (0x411ba3): ведро полное, пауза сброшена. */
  startDay(w: WellDefLike) {
    this.cooldown = 0;
    this.progress = w.fill_time;
  }

  update(dt: number, w: WellDefLike) {
    if (this.cooldown <= 0) this.progress = Math.min(w.fill_time, this.progress + dt);
    else this.cooldown -= dt;
  }

  /** Доля наполнения для картинки ведра. */
  frac(w: WellDefLike) {
    return this.progress / w.fill_time;
  }

  /** Сколько литров сейчас в ведре: round(наполнение / fill_time · water_capacity). */
  liters(w: WellDefLike) {
    return Math.floor((this.progress / w.fill_time) * w.water_capacity + 0.5);
  }

  /** Забрать воду (не больше свободного места room): пустое ведро не наливает, после нажатия пауза delay. */
  take(w: WellDefLike, room: number): number {
    const n = Math.min(this.liters(w), room);
    if (n <= 0) return 0;
    this.progress = 0;
    this.cooldown = w.delay;
    return n;
  }
}

/** Часы дня фермы: оставшееся время, тик последних пяти секунд и конец дня. */
export class DayTimer {
  left = 0;
  private lastTick = -1;

  /** Начать день длиной seconds (Game.dayCur). */
  start(seconds: number) {
    this.left = seconds;
    this.lastTick = -1;
  }

  /** Убавить dt: tick — секунда (1…5), на смене которой звучит tick.ogg, иначе null; ended — время вышло. */
  tick(dt: number): { tick: number | null; ended: boolean } {
    this.left -= dt;
    const left = Math.ceil(this.left);
    let tick: number | null = null;
    if (left <= 5 && left > 0 && left !== this.lastTick) {
      this.lastTick = left;
      tick = left;
    }
    return { tick, ended: this.left <= 0 };
  }

  /** Доля пройденного дня (0 — начало, 1 — конец): по ней поворачивается стрелка часов. */
  frac(dayLength: number) {
    return 1 - Math.max(0, this.left) / dayLength;
  }
}
