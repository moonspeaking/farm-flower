// Модели фермы без Pixi: часы дня, ведро колодца, предупреждения старта дня, погода и быстрые бонусы.
import { defaultRandom } from "./rng";
import type { Weather } from "./state";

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

/** Погода дня (exe 0x411bbe): до 5-го дня всегда обычная, дальше поровну обычная, солнце и дождь. */
export function rollDayWeather(day: number, random = defaultRandom): Weather {
  if (day < 5) return "normal";
  return (["normal", "sun", "rain"] as const)[Math.floor(random() * 3)];
}

export type DayWarning = "low_water" | "full_storage" | "low_storage_capacity" | null;

/**
 * Предупреждение перед началом дня: воды меньше, чем растений; на складе нет места совсем; места меньше,
 * чем растений (появится несобранный плод). Тексты — в warnings локации.
 */
export function dayWarning(plants: number, water: number, freeStorage: number): DayWarning {
  if (water < plants) return "low_water";
  if (freeStorage <= 0) return "full_storage";
  if (freeStorage < plants) return "low_storage_capacity";
  return null;
}

/**
 * Ступени быстрых бонусов (exe, HintLayer): при созревании / жажде запись получает v = 1,0 и теряет по секунде в секунду;
 * v > 0,5 — «лучший» (×4), v > 0,25 — «хороший» (×3), иначе «обычный» (×2), на v ≤ 0 окно закрыто.
 * Опыт за действие начисляет сам HintLayer: base × множитель вместо base, а не сверх него.
 */
const BONUS_TIERS = [
  { within: 0.5, suffix: "_best", mult: 4 },
  { within: 0.75, suffix: "_good", mult: 3 },
  { within: 1, suffix: "", mult: 2 },
];

/** Ступень быстрого бонуса по остатку окна seconds; null — окно закрыто, бонуса нет. */
export function bonusTier(seconds: number) {
  return BONUS_TIERS.find((t) => seconds < t.within) ?? null;
}

export interface ComboHit {
  /** Суффикс ключа подписи: _best / _good / "". */
  suffix: string;
  /** Множитель опыта. */
  mult: number;
  /** Номер действия в серии (1 — первое). */
  count: number;
}

/** Серии быстрых действий: сбор и полив считаются отдельно (exe HintLayer +0x78 у сбора, +0x7c у полива). */
export class ActionCombo {
  private readonly counts: Record<"gather" | "pour", number> = { gather: 1, pour: 1 };

  /** Успешное быстрое действие через seconds после открытия окна; null — окно закрыто, бонуса нет. */
  hit(kind: "gather" | "pour", seconds: number): ComboHit | null {
    const tier = bonusTier(seconds);
    if (!tier) return null;
    const count = this.counts[kind];
    this.counts[kind] = count + 1;
    return { suffix: tier.suffix, mult: tier.mult, count };
  }

  /** Окно закрылось без действия — серия начинается заново (0x49ef20). */
  miss(kind: "gather" | "pour"): void {
    this.counts[kind] = 1;
  }
}

/** «Экономный Полив» (exe, HintLayer: сравнение с 3,0): растению осталось жить не больше стольких секунд. */
export const ECONOM_POUR_LEFT = 3;
/** Награда опытом = обычная награда действия × множитель (в exe: imul на 2 / 3 / 4, у «Экономного Полива» shl 1). */
export const ECONOM_POUR_MULT = 2;

/** Множитель урона серии ударов подряд (combo_set): последняя ступень, чей count достигнут; иначе 1. */
export function comboDamage(hits: number, comboSet: { count: number; damage: number }[]): number {
  let mult = 1;
  for (const c of comboSet) if (hits >= c.count) mult = c.damage;
  return mult;
}
