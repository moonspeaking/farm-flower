// Эффекты статуй фермы (корень/магазин location_N/<вид>) без Pixi: чистые формулы и броски из params.
// exe: сова 0x569750, Нептун 0x503b00, часы 0x505730/0x5057d0, алтарь 0x4fe7d0, горн 0x504bc0/0x504650.
import type { Random } from "./rng";
import { rand } from "./rules";

export type StatueParams = Record<string, number | string>;

const num = (p: StatueParams, key: string) => Number(p[key] ?? 0);

/** Опыт совы: ⌊exp · остаток активности / длина активности⌋ + 1. */
export function owlExp(params: StatueParams, leftAtTap: number): number {
  return Math.trunc(num(params, "exp") * leftAtTap) + 1;
}

/** Удар Нептуна: урон rand(min..max) и добавка к множителю приза вредителей (prize_k). */
export function neptunStrike(params: StatueParams, random: Random): { damage: number; prizeK: number } {
  return {
    damage: rand(num(params, "min_damage"), num(params, "max_damage"), random),
    prizeK: num(params, "prize_k"),
  };
}

/** Часы: замедление вредителей в slow_k раз (0/пусто — без замедления) на max_activete_time секунд. */
export function clockSlow(params: StatueParams): { slow: number; duration: number } {
  return { slow: num(params, "slow_k") || 1, duration: num(params, "max_activete_time") };
}

/** Алтарь: случайный приз из items в position + сдвиг в пределах drop_offset. */
export function altarPrize(params: StatueParams, random: Random): { name: string; x: number; y: number } | null {
  const items = String(params.items ?? "").split(";").map((x) => x.trim()).filter(Boolean);
  if (!items.length) return null;
  const name = items[Math.min(items.length - 1, Math.floor(random() * items.length))];
  const at = String(params.position ?? "").split(";").map(Number);
  const off = String(params.drop_offset ?? "0;0").split(";").map(Number);
  if (at.length !== 2 || !at.every(Number.isFinite)) return null;
  const ox = Number.isFinite(off[0]) ? off[0] : 0;
  const oy = Number.isFinite(off[1]) ? off[1] : 0;
  return { name, x: at[0] + random() * ox, y: at[1] + random() * oy };
}

/** Горн: сколько вредителей призвать (round(rand(min..max))), их строки и добавка prize_k. */
export function hornSummon(params: StatueParams, random: Random): { left: number; specs: string[]; prizeK: number } {
  return {
    left: Math.trunc(rand(num(params, "min_bugs"), num(params, "max_bugs"), random) + 0.5),
    specs: String(params.bugs ?? "").split(";").map((x) => x.trim()).filter(Boolean),
    prizeK: num(params, "prize_k"),
  };
}
