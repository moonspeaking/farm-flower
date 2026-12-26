// Чистые расчёты вредителей и Робина без Pixi: характеристики, модификаторы, мишень комбо, голод и шансы.
import type { BugMods } from "./bug-arriver";
import type { Random } from "./rng";
import { randomInt } from "./rng";
import type { BugDef } from "./rules";

export interface BugStats {
  life: number;
  maxLife: number;
  speed: number;
  attack: number;
  exp: number;
  /** Множитель приза (prize_k из bugs, exe поле +0x100). */
  prizeMul: number;
  /** Гарантированных призов из строки волны ($). */
  prizes: number;
  /** Уровень модификатора (@), 0 — без ауры. */
  bugLevel: number;
}

/** Базовые характеристики вредителя до модификаторов строки волны (exe: конструктор Bug, lifeK — сложность). */
export function baseBugStats(def: BugDef, lifeK = 1): BugStats {
  const life = (def.life ?? 1) * lifeK;
  return {
    life,
    maxLife: life,
    speed: def.speed ?? 40,
    attack: def.attack ?? 1,
    exp: def.exp ?? 0,
    prizeMul: def.prize_k ?? 1,
    prizes: 0,
    bugLevel: 0,
  };
}

/**
 * Модификаторы строки волны (exe 0x40e0a0): жизнь × *; опыт = ⌊опыт · (1 + * / 3 + # / 3)⌋;
 * скорость = round(скорость · #); атака = round(атака · +); $ — гарантированные призы.
 */
export function applyBugMods(stats: BugStats, m: BugMods): BugStats {
  stats.bugLevel = m.level;
  stats.life *= m.life;
  stats.maxLife = stats.life;
  stats.exp = Math.trunc(stats.exp * (1 + m.life / 3 + m.speed / 3));
  stats.speed = Math.trunc(stats.speed * m.speed + 0.5);
  stats.attack = Math.trunc(stats.attack * m.attack + 0.5);
  stats.prizes = m.prizes;
  return stats;
}

/**
 * Новая мишень серии (exe 0x410070): случайная точка (rand % (2r − 25)) по обеим осям
 * в квадрате радиуса нажатия (центр — середина зоны нажатия).
 */
export function comboTargetPos(clickRadius: number, random: Random): [number, number] {
  const r = clickRadius;
  const span = Math.max(1, 2 * r - 25);
  return [-r + Math.floor(random() * span), -2 * r + Math.floor(random() * span)];
}

/** Попадание по мишени: квадрат 25 × 25 от её левого верхнего угла (exe 0x430d19). Мишени нет — любое попадание. */
export function comboTargetHit(target: { x: number; y: number } | null, lx: number, ly: number): boolean {
  return !target || (lx >= target.x && lx < target.x + 25 && ly >= target.y && ly < target.y + 25);
}

export interface HelperHungerDef {
  hunger_min: number;
  hunger_max: number;
}

/**
 * Срок жажды Робина: случайное целое round(hunger_min) … round(hunger_max) секунд,
 * на лёгком уровне ×10 (дольше дня, поэтому на лёгком Робин жаждет редко).
 */
export function helperHungerTotal(def: HelperHungerDef, difficulty: string, random: Random): number {
  const lo = Math.round(def.hunger_min);
  const hi = Math.round(def.hunger_max);
  return (lo + randomInt(hi - lo + 1, random)) * (difficulty === "casual" ? 10 : 1);
}

/** Вероятность дела Робина (exe 0x459420): start_skill_prob + per_level_skill_prob × уровень умения; не ограничивается единицей. */
export function helperChance(def: { start_skill_prob: number; per_level_skill_prob: number }, level: number): number {
  return def.start_skill_prob + def.per_level_skill_prob * level;
}

/** Случайный вредитель из списка волны/горна (равномерно). */
export function pickBugSpec<T>(specs: readonly T[], random: Random): T | undefined {
  return specs.length ? specs[randomInt(specs.length, random)] : undefined;
}
