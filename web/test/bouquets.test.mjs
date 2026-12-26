import assert from "node:assert/strict";
import { test } from "node:test";
import { importTs } from "../import-ts.mjs";

const { autoFill, placeFromStock, movePlaced, returnToStock, isOrderComplete, sellableProducts } =
  await importTs("./src/bouquet-assembly.ts");
const { applyBouquetDrop, basketDropPoint, resolveDropTarget } = await importTs("./src/bouquet-drop.ts");
const { BASKET, CONES } = await importTs("./src/bouquet-layout.ts");

const order = (items, placed = items.map(() => null)) => ({ items, placed });

test("placeFromStock/movePlaced/returnToStock: склад и места букета", () => {
  const orders = [order(["a", "b"]), order(["a", "a"])];
  const storage = new Map([["a", 2]]);
  assert.equal(placeFromStock(orders, storage, 0, 0), "a");
  assert.deepEqual(orders[0].placed, ["a", null]);
  assert.equal(storage.get("a"), 1);
  assert.equal(placeFromStock(orders, storage, 0, 0), null); // место занято
  assert.equal(placeFromStock(orders, storage, 0, 1), null); // нужен b, а не a
  assert.equal(placeFromStock(orders, storage, 99, 0), null); // нет заказа
  assert.equal(placeFromStock(orders, storage, 0, 5), null); // нет места

  // переложить из первого заказа во второй на подходящее свободное место
  assert.equal(movePlaced(orders, { oi: 0, si: 0 }, { oi: 1, si: 0 }), "a");
  assert.deepEqual(orders[0].placed, [null, null]);
  assert.deepEqual(orders[1].placed, ["a", null]);
  assert.equal(movePlaced(orders, { oi: 1, si: 0 }, { oi: 1, si: 0 }), null); // место занято
  assert.equal(movePlaced(orders, { oi: 0, si: 0 }, { oi: 1, si: 1 }), null); // пусто

  // вернуть с букета в запасы
  assert.equal(returnToStock(orders, storage, 1, 0), "a");
  assert.deepEqual(orders[1].placed, [null, null]);
  assert.equal(storage.get("a"), 2);
  assert.equal(returnToStock(orders, storage, 1, 0), null);
  assert.equal(isOrderComplete(orders[0]), false);
  orders[0].placed = ["a", "b"];
  assert.equal(isOrderComplete(orders[0]), true);
  assert.equal(isOrderComplete(order([])), false);
  assert.equal(isOrderComplete(undefined), false);

  const storage2 = new Map([["b", 1], ["a", 2], ["c", 0]]);
  assert.deepEqual(sellableProducts(storage2), ["a", "b"]);
});

test("autoFill: уровень 0 ничего не делает, уровень 1 — одно место, уровень 2 — весь заказ", () => {
  const storage = new Map([["a", 3], ["b", 1]]);
  const orders = [order(["a", "b", "a"]), order(["b", "a"])];
  assert.deepEqual(autoFill(0, orders, storage, { oi: 0, si: 0 }), []);
  assert.deepEqual(orders[0].placed, [null, null, null]);

  // уровень 1: только указанное место (если цветок есть на складе)
  assert.deepEqual(autoFill(1, orders, storage, { oi: 0, si: 1 }), [{ oi: 0, si: 1, product: "b" }]);
  assert.deepEqual(orders[0].placed, [null, "b", null]);
  assert.equal(storage.get("b"), 0);
  assert.deepEqual(autoFill(1, orders, storage, { oi: 0, si: 1 }), []); // занято
  assert.deepEqual(autoFill(1, orders, storage, { oi: 0, si: 2 }), [{ oi: 0, si: 2, product: "a" }]);
  assert.equal(storage.get("a"), 2);

  // уровень 2: все подходящие пустые места только выбранного заказа, по порядку мест
  const s2 = new Map([["a", 1], ["b", 1]]);
  const o2 = [order(["a", "b", "a"]), order(["b", "a", "b"])];
  const moves = autoFill(2, o2, s2, { oi: 0, si: 0 });
  assert.deepEqual(moves, [
    { oi: 0, si: 0, product: "a" },
    { oi: 0, si: 1, product: "b" },
  ]);
  assert.deepEqual(o2[0].placed, ["a", "b", null]); // на второй «a» склада уже нет
  assert.deepEqual(o2[1].placed, [null, null, null]); // чужой заказ не трогается
  assert.equal(s2.get("a"), 0);
  assert.equal(s2.get("b"), 0);
  assert.deepEqual(autoFill(2, o2, s2, { oi: 0, si: 2 }), []); // всё, что можно, уже поставлено
  assert.deepEqual(autoFill(2, o2, s2, { oi: 99, si: 0 }), []);
  assert.deepEqual(autoFill(2, o2, s2), []);
});

test("bouquet-drop: цель броска (место, заказ, корзина) и применение к заказам/складу", () => {
  const [cx, cy] = CONES[0];
  const orders = [order(["a", "b"]), order(["a"])];
  assert.deepEqual(resolveDropTarget(cx, cy, "a", orders), { kind: "slot", oi: 0, si: 0 });
  assert.deepEqual(resolveDropTarget(cx, cy, "b", orders), { kind: "slot", oi: 0, si: 1 });
  assert.deepEqual(resolveDropTarget(cx, cy, "c", orders), { kind: "order", oi: 0 });
  orders[0].placed[0] = "a";
  assert.deepEqual(resolveDropTarget(cx, cy, "a", orders), { kind: "order", oi: 0 });
  assert.deepEqual(resolveDropTarget(BASKET.x + 4, BASKET.y + 4, "a", orders), { kind: "basket" });
  assert.deepEqual(resolveDropTarget(0, 0, "a", orders), { kind: "none" });
  assert.deepEqual(basketDropPoint(0, 0), [BASKET.x + 12, BASKET.y + 12]);
  assert.deepEqual(basketDropPoint(9999, 9999), [BASKET.x + BASKET.width - 12, BASKET.y + BASKET.height - 12]);

  // из корзины в место заказа: склад − 1, место заполнено
  const o1 = [order(["a", "b"]), order(["a"])];
  const st = new Map([["a", 2]]);
  let out = applyBouquetDrop(o1, st, null, { kind: "slot", oi: 0, si: 0 });
  assert.deepEqual(out, { kind: "placed", oi: 0, si: 0, fromSlot: false });
  assert.equal(o1[0].placed[0], "a");
  assert.equal(st.get("a"), 1);
  assert.deepEqual(applyBouquetDrop(o1, st, null, { kind: "slot", oi: 0, si: 0 }), { kind: "none" });
  // из корзины в корзину — без изменения модели
  assert.deepEqual(applyBouquetDrop(o1, st, null, { kind: "basket" }), { kind: "basket" });
  // чужой заказ / мимо
  assert.deepEqual(applyBouquetDrop(o1, st, null, { kind: "order", oi: 0 }), { kind: "none" });
  assert.deepEqual(applyBouquetDrop(o1, st, null, { kind: "none" }), { kind: "none" });

  // переложить с места одного букета в другой
  out = applyBouquetDrop(o1, st, { oi: 0, si: 0 }, { kind: "slot", oi: 1, si: 0 });
  assert.deepEqual(out, { kind: "placed", oi: 1, si: 0, fromSlot: true });
  assert.deepEqual(o1[0].placed, [null, null]);
  assert.deepEqual(o1[1].placed, ["a"]);
  assert.equal(st.get("a"), 1);
  // снять с букета в корзину — возврат на склад
  out = applyBouquetDrop(o1, st, { oi: 1, si: 0 }, { kind: "basket" });
  assert.deepEqual(out, { kind: "returned", product: "a" });
  assert.deepEqual(o1[1].placed, [null]);
  assert.equal(st.get("a"), 2);
});
