// Бросок цветка на экране букетов без Pixi: куда попал курсор и как это меняет заказы/склад.
import { movePlaced, placeFromStock, returnToStock } from "./bouquet-assembly";
import { BASKET, BASKET_DROP, CONES } from "./bouquet-layout";
import type { BouquetOrder } from "./state";

export type BouquetDropTarget =
  | { kind: "slot"; oi: number; si: number }
  | { kind: "order"; oi: number }
  | { kind: "basket" }
  | { kind: "none" };

/** Куда попал брошенный цветок: подходящее свободное место букета, чужой заказ, корзина или мимо. */
export function resolveDropTarget(x: number, y: number, product: string, orders: readonly BouquetOrder[]): BouquetDropTarget {
  const oi = CONES.findIndex(([cx, cy]) => Math.abs(x - cx) < 62 && y > cy - 70 && y < cy + 50);
  if (oi >= 0) {
    const order = orders[oi];
    const si = order ? order.items.findIndex((it, i) => it === product && !order.placed[i]) : -1;
    return order && si >= 0 ? { kind: "slot", oi, si } : { kind: "order", oi };
  }
  if (x >= BASKET_DROP.x && x <= BASKET_DROP.x + BASKET_DROP.width && y >= BASKET_DROP.y && y <= BASKET_DROP.y + BASKET_DROP.height) {
    return { kind: "basket" };
  }
  return { kind: "none" };
}

export type DropOutcome =
  | { kind: "placed"; oi: number; si: number; fromSlot: boolean }
  | { kind: "returned"; product: string }
  | { kind: "basket" }
  | { kind: "none" };

/** Применить бросок цветка product из корзины (fromSlot = null) или с места букета к найденной цели. */
export function applyBouquetDrop(
  orders: BouquetOrder[],
  storage: Map<string, number>,
  fromSlot: { oi: number; si: number } | null,
  target: BouquetDropTarget,
): DropOutcome {
  if (target.kind === "slot") {
    const moved = fromSlot
      ? movePlaced(orders, fromSlot, { oi: target.oi, si: target.si })
      : placeFromStock(orders, storage, target.oi, target.si);
    return moved ? { kind: "placed", oi: target.oi, si: target.si, fromSlot: !!fromSlot } : { kind: "none" };
  }
  if (target.kind === "basket") {
    if (!fromSlot) return { kind: "basket" };
    const returned = returnToStock(orders, storage, fromSlot.oi, fromSlot.si);
    return returned ? { kind: "returned", product: returned } : { kind: "none" };
  }
  return { kind: "none" };
}

/** Точка внутри корзины с отступом 12 px от краёв (куда кладётся возвращённый/отпущенный цветок). */
export function basketDropPoint(x: number, y: number): [number, number] {
  return [
    Math.min(Math.max(x, BASKET.x + 12), BASKET.x + BASKET.width - 12),
    Math.min(Math.max(y, BASKET.y + 12), BASKET.y + BASKET.height - 12),
  ];
}
