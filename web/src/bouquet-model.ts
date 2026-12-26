// Заказы на букеты и их цены без Pixi и без Game: чистые операции над состоянием заказов.
// exe: 0x433fc0 (заполнение пустых мест), 0x434050 → 0x434270 (место проданного), 0x434580 (случайный букет).
import type { Random } from "./rng";
import type { Rules } from "./rules";
import type { BouquetOrder } from "./state";

export interface BouquetState {
  next: number;
  orders: BouquetOrder[];
  done: number;
}

export interface BouquetContext {
  day: number;
  storage: ReadonlyMap<string, number>;
  random: Random;
}

/**
 * Заказы — 4 места: пустые заполняются при открытии экрана букетов.
 * Место остаётся пустым (items = []), если букет не собрался: нет нужных цветов на складе.
 */
export function fillOrders(rules: Rules, state: BouquetState, ctx: BouquetContext): void {
  while (state.orders.length < 4) state.orders.push({ items: [], placed: [] });
  for (let i = 0; i < 4; i++) {
    if (state.orders[i].items.length) continue;
    const items = nextOrderItems(rules, state, ctx);
    if (!items) continue;
    state.orders[i] = { items, placed: items.map(() => null) };
  }
}

/**
 * Место проданного заказа (exe 0x434050 → 0x434270): новый заказ ставится, только если он собрался; иначе
 * проданный букет остаётся в нём тем же рецептом, цветы с него снимаются. Пустого конуса не бывает.
 */
export function replaceSold(rules: Rules, state: BouquetState, oi: number, ctx: BouquetContext): void {
  const old = state.orders[oi];
  if (!old) return;
  state.orders[oi] = { items: old.items, placed: old.items.map(() => null) };
  const items = nextOrderItems(rules, state, ctx);
  if (items) state.orders[oi] = { items, placed: items.map(() => null) };
}

/**
 * Следующий заказ (exe 0x434270): сначала bouquet_set по порядку; когда он кончился — случайный букет, а если тот не
 * собрался (или случайных нет) — номер в bouquet_set становится половиной длины списка и заказ берётся оттуда.
 */
export function nextOrderItems(rules: Rules, state: BouquetState, ctx: BouquetContext): string[] | null {
  const fixed = rules.bouquets ?? [];
  if (state.next >= fixed.length) {
    const items = rules.bouquet_random?.entries.length ? randomBouquet(rules, ctx) : null;
    if (items) return items;
    state.next = fixed.length >> 1;
  }
  if (!fixed.length) return null;
  return [...fixed[state.next++]];
}

/**
 * Случайный букет (exe 0x434580). Кандидаты — цветы products, которые сейчас есть на складе. Запись — последняя с day
 * не больше текущего дня. Размер: r = rand · (p3 + p4 + p5); r ≤ p3 — 3 цветка, r ≤ p3 + p4 — 4, иначе 5.
 * Каждый цветок — по весам p_<цветок> среди кандидатов; если кандидатов нет, букет не собирается.
 */
export function randomBouquet(rules: Rules, { day, storage, random }: BouquetContext): string[] | null {
  const rs = rules.bouquet_random;
  if (!rs) return null;
  const avail = new Set(rs.products.filter((p) => (storage.get(p) ?? 0) > 0));
  let cur: (typeof rs.entries)[number] | undefined;
  for (const e of rs.entries) {
    if (e.day > day) break;
    cur = e;
  }
  if (!cur) return null;
  const weights = Object.entries(cur.weights).filter(([p]) => avail.has(p));
  const total = weights.reduce((a, [, w]) => a + w, 0);
  // нет доступных цветов со склада — заказ не собирается, и ГПСЧ не тратится впустую
  if (total <= 0) return null;
  const [p3, p4, p5] = cur.sizes;
  const r = random() * (p3 + p4 + p5);
  const size = r <= p3 ? 3 : r <= p3 + p4 ? 4 : 5;
  const out: string[] = [];
  for (let i = 0; i < size; i++) {
    let x = random() * total;
    const hit = weights.find(([, w]) => (x <= w ? true : ((x -= w), false)));
    if (!hit) return null;
    out.push(hit[0]);
  }
  return out;
}

/** Цена букета: сумма цен цветов × bouquet_price_k × price_k размера (4 цветка — 1.15, 5 — 1.25), с умением торговли. */
export function orderPrice(rules: Rules, o: BouquetOrder, sellPrice: (base: number) => number): number {
  const sum = o.items.reduce((a, p) => a + (rules.products[p]?.price ?? 0), 0);
  const k = rules.bouquet_sizes?.[String(o.items.length)]?.price_k ?? 1;
  return sellPrice(sum * rules.bouquet_price_k * k);
}
