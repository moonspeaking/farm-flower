// Цветочный магазин (bouquets_screen): продажа плодов поштучно и «по одному виду», корзина с цветами,
// заказы на букеты — цветы берутся из корзины зажатой кнопкой мыши и переносятся в букет.
import { Container, Graphics, Rectangle, Sprite, Texture } from "pixi.js";
import { audio } from "./audio";
import { rgb } from "./popfont";
import { fmt, type Rules } from "./rules";
import type { Game } from "./state";
import { autoBouquetLevel } from "./autobouquet";
import { defaultRandom } from "./rng";
import { autoFill, isOrderComplete, sellableProducts, type BouquetMove } from "./bouquet-assembly";
import { applyBouquetDrop, basketDropPoint, resolveDropTarget } from "./bouquet-drop";
import { BASKET, BLOCK, BP, CONES, FLOWER_POINTS, SLOTS_XY } from "./bouquet-layout";
import { COLOR, drawTooltip, floatPoints, image, pop, tex, textButton, toast } from "./ui";

interface Loose {
  product: string;
  sprite: Sprite;
}

export class BouquetScreen extends Container {
  private readonly slots = new Container();
  private readonly basket = new Container();
  private readonly orders = new Container();
  private readonly drag = new Container();
  /** Описание плода (p_*_desc): показывается, пока курсор над иконкой цветка в ячейке продажи. */
  private readonly tip = new Container();
  private loose: Loose[] = [];
  /** slot — откуда взят цветок, если он лежал в букете (а не в корзине). */
  private held: { product: string; sprite: Sprite; from: Sprite; slot?: { oi: number; si: number } } | null = null;
  private time = 0;
  private ghosts: { sprite: Sprite; order: number; slot: number }[] = [];
  /** Подсказки туториала: цветок взят, цветок брошен (удачно или нет), заказ собран. */
  hooks: { picked?: (product: string) => void; dropped?: (ok: boolean) => void; completed?: () => void } = {};

  /** Где (в координатах экрана) лежит в корзине цветок product — для подсказки «возьмите ромашку». */
  flowerSpot(product: string): [number, number] | null {
    const l = this.loose.find((x) => x.product === product);
    if (!l) return null;
    const p = l.sprite.getGlobalPosition();
    return [p.x, p.y];
  }

  /** Куда нужно положить цветок product (пустое место в одном из заказов). */
  targetSpot(product: string): [number, number] | null {
    const g = this.ghosts.find((x) => this.game.bouquets.orders[x.order]?.items[x.slot] === product);
    if (!g) return null;
    const p = g.sprite.getGlobalPosition();
    return [p.x, p.y];
  }

  constructor(
    private readonly rules: Rules,
    private readonly game: Game,
    private readonly onClose: () => void,
  ) {
    super();
    const t = rules.texts;
    // при открытии экрана пустые места заказов заполняются (exe 0x433fc0)
    game.fillOrders();
    this.addChild(image(rules.location === 5 ? "bq_back_5" : "bq_back"), this.slots, this.orders, this.basket, this.drag, this.tip);
    this.tip.eventMode = "none";
    this.eventMode = "static";
    this.hitArea = new Rectangle(0, 0, 800, 600);

    // screen_caption (120; 47) 666×50 по центру, stat_control_fonts_menu_normal
    const caption = pop(t.bouquets_screen.flower_shop_caption ?? "Цветочный Магазин", "stat_control_fonts_menu_normal", COLOR.white, { align: "center" });
    caption.position.set(120 + 333, 47);
    this.addChild(caption);
    const back = textButton(t.buttons.back ?? "Назад", () => this.close());
    // exit (405; 525) 100×34, текст по центру
    back.position.set(405 + 50, 525 + 17);
    this.addChild(back);

    this.on("globalpointermove", (e) => this.move(e.global.x, e.global.y));
    this.on("pointerup", (e) => this.drop(e.global.x, e.global.y));
    this.on("pointerupoutside", (e) => this.drop(e.global.x, e.global.y));

    this.buildBasket();
    this.render();
    this.addChild(this.autoBar);
    this.renderAutoBar();
  }

  /** Полоса автосборки (auto_bouquet_level/control): прогресс до следующего уровня и значок уровня; подсказка при наведении. */
  private readonly autoBar = new Container();
  private autoTip: Container | null = null;

  private renderAutoBar() {
    const ab = this.rules.auto_bouquet;
    this.autoBar.removeChildren().forEach((c) => c.destroy({ children: true }));
    if (!ab) return;
    const st = autoBouquetLevel(ab.thresholds, this.game.autoSold);
    this.autoBar.position.set(...ab.position);
    if (st.max) {
      if (ab.complete) this.autoBar.addChild(image(ab.complete));
    } else {
      // exe 0x5587a0: картинка прогресса обрезается по доле, round(ширина · доля + 0.5)
      const lv = ab.levels[st.level];
      if (lv?.progress_image) {
        const t = tex(lv.progress_image);
        const w = Math.trunc(t.width * st.frac + 0.5);
        if (w > 0) {
          const bar = new Sprite(new Texture({ source: t.source, frame: new Rectangle(t.frame.x, t.frame.y, Math.min(w, t.width), t.height) }));
          bar.position.set(...lv.progress_pos);
          this.autoBar.addChild(bar);
        }
      }
      if (lv?.level_image) {
        const icon = image(lv.level_image);
        icon.position.set(...lv.level_pos);
        this.autoBar.addChild(icon);
      }
    }
    this.autoBar.eventMode = "static";
    this.autoBar.hitArea = new Rectangle(0, 0, ab.dimensions[0], ab.dimensions[1]);
    this.autoBar.removeAllListeners();
    this.autoBar.on("pointerover", () => this.showAutoTip());
    this.autoBar.on("pointerout", () => {
      this.autoTip?.destroy({ children: true });
      this.autoTip = null;
    });
  }

  /**
   * Подсказка (exe 0x558250): tooltips/auto_bouquet_<уровень> и, пока есть следующий уровень, «нужно продать %count%»
   * (count_1 при 1, count_2 при 2–4, count_less при 5 и больше — русские формы числа).
   */
  private showAutoTip() {
    const ab = this.rules.auto_bouquet;
    if (!ab || this.autoTip) return;
    const tt = this.rules.texts.tooltips ?? {};
    const st = autoBouquetLevel(ab.thresholds, this.game.autoSold);
    const lines = [tt[`auto_bouquet_${st.level}`] ?? ""];
    if (!st.max) {
      const key = st.left === 1 ? "auto_bouquet_count_1" : st.left < 5 ? "auto_bouquet_count_2" : "auto_bouquet_count_less";
      lines.push(fmt(tt[key] ?? "%count%", { count: st.left }));
    }
    const text = lines.map((l) => l.trim()).filter(Boolean).join("\n");
    if (!text) return;
    const label = pop(text, "Dialog", COLOR.white, { wrap: 260 });
    const box = new Container();
    const bg = new Graphics();
    box.addChild(bg, label);
    drawTooltip(bg, label);
    box.position.set(ab.position[0] - 7, ab.position[1] - label.textHeight - 22);
    this.autoTip = box;
    this.addChild(box);
  }

  /**
   * Нажатие на свободное место букета (exe 0x510950): правила автосборки — в bouquet-assembly.ts,
   * здесь анимация переноса и обновление экрана.
   */
  private autoTap(oi: number, si: number) {
    const ab = this.rules.auto_bouquet;
    if (!ab) return;
    const level = autoBouquetLevel(ab.thresholds, this.game.autoSold).level;
    if (level <= 0) return;
    const moves = autoFill(level, this.game.bouquets.orders, this.game.storage, { oi, si });
    if (!moves.length) return;
    moves.forEach((m) => this.animateAutoMove(m));
    this.afterAuto(oi);
  }

  /** Перенос из корзины на место букета: убрать цветок из корзины и показать полёт (exe 0x511060). */
  private animateAutoMove(m: BouquetMove) {
    const idx = this.loose.findIndex((l) => l.product === m.product);
    const ghost = this.ghosts.find((g) => g.order === m.oi && g.slot === m.si)?.sprite;
    if (idx < 0) return;
    const from = this.loose[idx].sprite;
    if (ghost) this.flyFlower(m.product, [from.x, from.y], [ghost.x, ghost.y]);
    this.loose.splice(idx, 1)[0].sprite.destroy();
  }

  /**
   * Цветок летит по прямой за 0,25 с (exe 0x511060): t = progress/0,25 (константа 0x888744), кламп ≤ 1
   * (fcomp qword 1.0 — 0x880178), позиция = старт + (цель − старт)·t — линейный lerp, без дуги и сглаживания.
   */
  private flyFlower(product: string, from: [number, number], to: [number, number]) {
    const s = image(product);
    s.anchor.set(0.5);
    s.position.set(...from);
    this.addChild(s);
    let t = 0;
    const step = () => {
      if (s.destroyed) return;
      t += 1 / 60;
      const k = Math.min(1, t / 0.25);
      s.position.set(from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k);
      if (k >= 1) return void s.destroy();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  private afterAuto(oi: number) {
    audio.play("flower_put_");
    this.game.changed();
    if (isOrderComplete(this.game.bouquets.orders[oi])) this.complete(oi);
    this.render();
  }

  private close() {
    audio.play("btn_simple_button_activated");
    this.destroy({ children: true });
    this.onClose();
  }

  // ---------------------------------------------------------------- верхняя полка: продажа

  private render() {
    this.slots.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.hideTip();
    const t = this.rules.texts;
    sellableProducts(this.game.storage).slice(0, 9).forEach((product, i) => {
      const n = this.game.storage.get(product) ?? 0;
      const price = this.game.sellPrice(this.rules.products[product]?.price ?? 0);
      const x = BLOCK[0] + SLOTS_XY[i][0];
      const y = BLOCK[1] + SLOTS_XY[i][1];
      const slot = new Container();
      slot.position.set(x, y);
      // price_text (9; 9) 50×20, image (0; 25) 60×50, count_text (0; 75) 80×25 — чёрным шрифтом default_text (Dialog)
      const priceText = pop(fmt(t.shop.price, { price }), "Dialog", COLOR.black);
      priceText.position.set(9, 9);
      const pic = image(product);
      pic.anchor.set(0.5);
      pic.scale.set(Math.min(1, 60 / pic.texture.width, 50 / pic.texture.height));
      pic.position.set(30, 50);
      // наведение на цветок — название и описание плода (как p_*_desc в первой части); на сенсорных экранах — нажатие
      pic.eventMode = "static";
      pic.on("pointerover", () => this.showTip(product, x + 30, y + 50));
      pic.on("pointerdown", () => this.showTip(product, x + 30, y + 50));
      for (const ev of ["pointerout", "pointerup", "pointerupoutside"]) pic.on(ev, () => this.hideTip());
      const count = pop(String(n), "Dialog", COLOR.black, { align: "center" });
      count.position.set(40, 75);
      slot.addChild(priceText, pic, count);
      // sell_all (9; 99) и sell (7; 130), обе 50×19, текст по центру — «Все» над «Один», стиль shop
      const all = textButton(t.shop_buttons.sell_all ?? "Все", () => this.sell(product, n), "shop");
      all.position.set(9 + 25, 99 + 9);
      const one = textButton(t.shop_buttons.sell ?? "Один", () => this.sell(product, 1), "shop");
      one.position.set(7 + 25, 130 + 9);
      // область нажатия — вся нарисованная в фоне плашка (около 64 × 24), а не только буквы: на телефоне и планшете в них не попасть
      for (const b of [one, all]) b.hitArea = new Rectangle(b.textWidth / 2 - 32, b.textHeight / 2 - 12, 64, 24);
      slot.addChild(one, all);
      this.slots.addChild(slot);
    });
    this.renderOrders();
  }

  private showTip(product: string, cx: number, cy: number) {
    const names = this.rules.texts.names;
    const text = fmt(names[`${product}_desc`] ?? "") || fmt(names[product] ?? "");
    if (!text) return;
    this.hideTip();
    const label = pop(text.replace(/\s*\n\s*/g, "\n").trim(), "Dialog", COLOR.white, { wrap: 240 });
    const bg = new Graphics();
    this.tip.addChild(bg, label);
    drawTooltip(bg, label);
    const w = label.textWidth + 14;
    const h = label.textHeight + 14;
    // под иконкой; у нижнего и боковых краёв экрана сдвигается внутрь
    this.tip.position.set(Math.max(4, Math.min(800 - w - 4, cx - w / 2)), Math.min(600 - h - 4, cy + 30));
    this.tip.visible = true;
  }

  private hideTip() {
    this.tip.visible = false;
    this.tip.removeChildren().forEach((c) => c.destroy({ children: true }));
  }

  private sell(product: string, n: number) {
    const { count: k, earned } = this.game.sellProduct(product, n);
    if (!k) return;
    this.game.trophyBook.sold(earned);
    audio.play(k > 1 ? "sell_all" : "sell_one");
    floatPoints(this, `+${earned}`, 469, 230, rgb(255, 230, 90));
    // убираем с корзины нужное число цветов
    for (let i = 0; i < k; i++) {
      const idx = this.loose.map((l) => l.product).lastIndexOf(product);
      if (idx >= 0) this.loose.splice(idx, 1)[0].sprite.destroy();
    }
    this.game.changed();
    this.render();
  }

  // ---------------------------------------------------------------- корзина с цветами

  private buildBasket() {
    this.basket.removeChildren().forEach((c) => c.destroy());
    this.loose = [];
    for (const [product, n] of this.game.storage) for (let i = 0; i < n; i++) this.addLoose(product);
  }

  private addLoose(product: string, at?: [number, number]) {
    const s = image(product);
    s.anchor.set(0.5);
    const [x, y] = at ?? [BASKET.x + 20 + defaultRandom() * (BASKET.width - 40), BASKET.y + 20 + defaultRandom() * (BASKET.height - 40)];
    s.position.set(x, y);
    s.eventMode = "static";
    s.cursor = "grab";
    s.on("pointerdown", (e) => {
      e.stopPropagation();
      this.pick(product, s, e.global.x, e.global.y);
    });
    // кто лежит ниже, тот рисуется позже
    this.basket.addChild(s);
    this.basket.children.sort((a, b) => a.y - b.y);
    this.loose.push({ product, sprite: s });
  }

  private pick(product: string, from: Sprite, gx: number, gy: number, slot?: { oi: number; si: number }) {
    if (this.held) return;
    audio.play("flower_get");
    if (!slot) this.hooks.picked?.(product);
    const ghost = image(product);
    ghost.anchor.set(0.5);
    ghost.scale.set(1.1);
    this.drag.addChild(ghost);
    from.alpha = 0.25;
    this.held = { product, sprite: ghost, from, slot };
    this.move(gx, gy);
  }

  private move(gx: number, gy: number) {
    if (!this.held) return;
    const p = this.toLocal({ x: gx, y: gy });
    this.held.sprite.position.set(p.x, p.y);
  }

  private drop(gx: number, gy: number) {
    const h = this.held;
    if (!h) return;
    this.held = null;
    const p = this.toLocal({ x: gx, y: gy });
    h.sprite.destroy();
    const target = resolveDropTarget(p.x, p.y, h.product, this.game.bouquets.orders);
    const outcome = applyBouquetDrop(this.game.bouquets.orders, this.game.storage, h.slot ?? null, target);
    if (!h.slot) this.hooks.dropped?.(outcome.kind === "placed");
    if (outcome.kind === "placed") {
      // цветок ушёл в букет из корзины: убрать его спрайт из корзины
      if (!outcome.fromSlot) {
        const idx = this.loose.findIndex((l) => l.sprite === h.from);
        if (idx >= 0) this.loose.splice(idx, 1)[0].sprite.destroy();
      }
      audio.play("flower_put_");
      this.game.changed();
      if (isOrderComplete(this.game.bouquets.orders[outcome.oi])) this.complete(outcome.oi);
      this.render();
      return;
    }
    if (outcome.kind === "returned") {
      // снятый с букета цветок возвращается в запасы и ложится туда, где его отпустили
      this.addLoose(outcome.product, basketDropPoint(p.x, p.y));
      audio.play("flower_put_");
      this.game.changed();
      this.render();
      return;
    }
    if (outcome.kind === "basket") {
      // цветок из корзины переложили в другое место корзины
      h.from.position.set(...basketDropPoint(p.x, p.y));
      h.from.alpha = 1;
      this.basket.children.sort((a, b) => a.y - b.y);
      audio.play("flower_put_");
      return;
    }
    h.from.alpha = 1;
    // «не нужен» — только для цветка из корзины, брошенного на чужой заказ
    if (target.kind === "order" && !h.slot) toast(this, "Этот цветок здесь не нужен", p.x, p.y - 40);
  }

  // ---------------------------------------------------------------- заказы

  private renderOrders() {
    this.orders.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.ghosts = [];
    this.game.bouquets.orders.slice(0, 4).forEach((o, oi) => {
      if (!o.items.length) return; // пустое место: букет не собрался
      const [cx, cy] = CONES[oi];
      const price = this.game.orderPrice(o);
      // цена букета: в «Цветке Стихий» раздел bouquets_shop — шрифт root/font/default (BritannicBold14), цвет 255;255;255
      // (в первой игре этого раздела нет, и там цена чёрная)
      const tag = pop(fmt(this.rules.texts.shop.price, { price }), "BritannicBold14", COLOR.white, { align: "center", scale: 1.1 });
      tag.position.set(cx - 18, cy - 62);
      // букет на 4–5 цветов — в большом кульке big-flowers со сдвигом из bouquets/size_N (exe 0x4d1800)
      const size = this.rules.bouquet_sizes?.[String(o.items.length)];
      if (size?.image) {
        const big = image(size.image);
        big.position.set(BP[oi][0] + size.offset[0], BP[oi][1] + size.offset[1]);
        this.orders.addChild(big);
      }
      o.items.forEach((product, si) => {
        const s = image(o.placed[si] ?? product);
        s.anchor.set(0.5);
        const pts = FLOWER_POINTS[o.items.length] ?? FLOWER_POINTS[3];
        const [px, py] = pts[si] ?? pts[pts.length - 1];
        s.position.set(BP[oi][0] + px, BP[oi][1] + py);
        if (o.placed[si]) {
          // уже стоящий цветок можно снять и переложить: пока букет не собран, он остаётся в заказе
          s.eventMode = "static";
          s.cursor = "grab";
          s.on("pointerdown", (e) => {
            e.stopPropagation();
            const placed = o.placed[si];
            if (placed) this.pick(placed, s, e.global.x, e.global.y, { oi, si });
          });
        } else {
          // место ещё свободно: подсказка — полупрозрачный нужный цветок
          s.alpha = 0.4;
          s.tint = 0xcfe8ff;
          this.ghosts.push({ sprite: s, order: oi, slot: si });
          // автосборка: нажатие на свободное место
          s.eventMode = "static";
          s.on("pointertap", (e) => {
            e.stopPropagation();
            this.autoTap(oi, si);
          });
        }
        this.orders.addChild(s);
      });
      // цена — поверх цветов, чтобы букет её не закрывал
      this.orders.addChild(tag);
    });
  }

  private complete(oi: number) {
    const price = this.game.sellBouquet(oi);
    this.game.trophyBook.bouquetSold();
    this.game.trophyBook.sold(price);
    this.renderAutoBar();
    audio.play("bouquet_submited");
    this.hooks.completed?.();
    const [cx, cy] = CONES[oi];
    floatPoints(this, `+${price}`, cx, cy - 20, rgb(255, 230, 90));
    this.game.changed();
  }

  /** Пока цветок несут, подходящие свободные места в букетах пульсируют. */
  tick(dt: number) {
    this.time += dt;
    for (const g of this.ghosts) {
      const o = this.game.bouquets.orders[g.order];
      const need = o?.items[g.slot];
      const match = !!this.held && this.held.product === need;
      g.sprite.alpha = match ? 0.55 + 0.35 * Math.sin(this.time * 8) : 0.4;
    }
  }

  /** Вызывается фермой каждый кадр, пока экран открыт. */
  update(dt: number) {
    this.tick(dt);
  }
}

export { Graphics };
