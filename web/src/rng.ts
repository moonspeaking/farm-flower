// Генераторы случайных чисел: детерминированный Rng для игровой логики и defaultRandom для косметики.
// Единственное обращение к Math.random — здесь; игровые механики получают Random через Game.rng,
// визуальные эффекты, звук и значения по умолчанию — defaultRandom (его можно подменить в тестах/реплеях).

/** Функция, возвращающая число в [0, 1). */
export type Random = () => number;

let cosmeticRandom: Random = () => Math.random();

/** Косметический ГПСЧ по умолчанию (дождь, частицы, титры, выбор трека). */
export const defaultRandom: Random = () => cosmeticRandom();

/** Подменить косметический ГПСЧ (без аргумента — вернуть Math.random). */
export function setDefaultRandom(random?: Random): void {
  cosmeticRandom = random ?? (() => Math.random());
}

/** ГПСЧ mulberry32: быстрый, переносимый и сохраняемый в одном 32-битном состоянии. */
export class Rng {
  private state: number;

  constructor(seed = (Date.now() ^ Math.floor(defaultRandom() * 0x100000000)) >>> 0) {
    this.state = seed >>> 0 || 0x9e3779b9;
  }

  /** Следующее число в [0, 1). */
  next(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Детерминированно сохранённое состояние (для сохранения игры). */
  snapshot(): number {
    return this.state;
  }

  /** Восстановить состояние из сохранения; мусор игнорируется. */
  restore(state: unknown): void {
    if (typeof state === "number" && Number.isFinite(state)) this.state = state >>> 0 || 0x9e3779b9;
  }

  /** Целое в [0, n). */
  int(n: number): number {
    return Math.min(Math.max(0, Math.floor(this.next() * n)), Math.max(0, n - 1));
  }

  /** Действительное в [min, max). */
  between(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** Случайный элемент непустого массива. */
  pick<T>(items: readonly T[]): T {
    if (!items.length) throw new Error("Rng.pick: пустой список");
    return items[this.int(items.length)];
  }

  /** Испытание Бернулли: true с вероятностью p. */
  chance(p: number): boolean {
    return this.next() < p;
  }
}

/** Целое в [0, n) по любой функции Random (для чистых функций, принимающих random параметром). */
export function randomInt(n: number, random: Random): number {
  return Math.min(Math.max(0, Math.floor(random() * n)), Math.max(0, n - 1));
}

/** Действительное в [min, max) по функции Random. */
export function randomBetween(min: number, max: number, random: Random): number {
  return min + random() * (max - min);
}
