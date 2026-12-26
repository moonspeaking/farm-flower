// Сборка букетов без Pixi и без экрана: перенос цветов из запасов (корзины) в места заказов,
// перекладывание/возврат и автосборка (exe 0x510950, 0x510b80, 0x510da0).
import type { BouquetOrder } from "./state";

export interface BouquetMove {
  oi: number;
  si: number;
  product: string;
}

/** Положить цветок из запасов в свободное место заказа; null — место занято/не тот цветок/нет на складе. */
export function placeFromStock(orders: BouquetOrder[], storage: Map<string, number>, oi: number, si: number): string | null {
  const order = orders[oi];
  const product = order?.items[si];
  if (!order || !product || order.placed[si] || (storage.get(product) ?? 0) <= 0) return null;
  storage.set(product, (storage.get(product) ?? 0) - 1);
  order.placed[si] = product;
  return product;
}

/** Переложить уже стоящий в букете цветок в другое свободное место (в том же или другом заказе). */
export function movePlaced(orders: BouquetOrder[], from: { oi: number; si: number }, to: { oi: number; si: number }): string | null {
  const src = orders[from.oi];
  const dst = orders[to.oi];
  const product = src?.placed[from.si];
  if (!src || !dst || !product || dst.placed[to.si] || dst.items[to.si] !== product) return null;
  src.placed[from.si] = null;
  dst.placed[to.si] = product;
  return product;
}

/** Снять цветок с места букета обратно в запасы (корзину). */
export function returnToStock(orders: BouquetOrder[], storage: Map<string, number>, oi: number, si: number): string | null {
  const order = orders[oi];
  const product = order?.placed[si];
  if (!order || !product) return null;
  order.placed[si] = null;
  storage.set(product, (storage.get(product) ?? 0) + 1);
  return product;
}

export function isOrderComplete(order: BouquetOrder | undefined): boolean {
  return !!order && order.items.length > 0 && order.placed.every(Boolean);
}

/** Виды цветов для верхней полки продажи: только с ненулевым остатком, по алфавиту. */
export function sellableProducts(storage: ReadonlyMap<string, number>): string[] {
  return [...storage.entries()].filter(([, n]) => n > 0).map(([p]) => p).sort();
}

/**
 * Автосборка букета (exe 0x510950): уровень 1 — нужный цветок переносится в указанное место (0x510b80);
 * уровень 2 — в заказ переносятся все подходящие цветы, какие есть на складе (0x510da0).
 * Возвращает список перенесённых цветов (для анимации/звука на экране).
 */
export function autoFill(
  level: number,
  orders: BouquetOrder[],
  storage: Map<string, number>,
  target?: { oi: number; si: number },
): BouquetMove[] {
  if (level <= 0 || !target) return [];
  const moves: BouquetMove[] = [];
  const put = (oi: number, si: number): boolean => {
    const product = placeFromStock(orders, storage, oi, si);
    if (!product) return false;
    moves.push({ oi, si, product });
    return true;
  };
  if (level < 2) {
    put(target.oi, target.si);
    return moves;
  }
  const order = orders[target.oi];
  if (!order) return moves;
  order.items.forEach((_, si) => {
    if (!order.placed[si]) put(target.oi, si);
  });
  return moves;
}
