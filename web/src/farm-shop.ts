// Магазин на ферме: кнопки на грядках и объектах, покупка растений/грядок/ёмкостей/статуй/колодца и окно воды.
import { Container, Graphics, type Sprite } from "pixi.js";
import { audio } from "./audio";
import { rgb } from "./popfont";
import type { RidgeView } from "./ridge";
import { fmt, type Place, type Rules } from "./rules";
import type { Game } from "./state";
import type { Statue } from "./statue";
import type { Tutorial } from "./tutorial";
import { COLOR, dialog, H, image, loadImages, pop, shopButton, type ShopButton, toast, W } from "./ui";
import { wellOffer } from "./well";

/** Пузыри туториала у статуй (properties_ru.xml tutorial/<вид>/@baloon_pos). */
const STATUE_BALLOONS: Record<string, [number, number]> = {
  owl: [680, 200], neptun: [700, 400], altar: [200, 500], horn: [620, 500], clock: [720, 500],
};

export interface FarmShopHost {
  ridges(): RidgeView[];
  statues(): Statue[];
  ui(): Container;
  tutorial(): Tutorial;
  well(): Sprite;
  mode(): "shop" | "day";
  hasBouquets(): boolean;
  afterPurchase(): void;
  markTutorial(flag: string): void;
  addRidge(place: Place): void;
  renderStorages(): void;
  syncWell(): void;
  openBouquets(): void;
}

export class FarmShop {
  readonly layer = new Container();
  private plantTarget: RidgeView | null = null;
  private sellTarget: RidgeView | null = null;
  private buyTarget: string | null = null;
  private readonly statueShown: Record<string, number> = {};

  constructor(private readonly rules: Rules, private readonly game: Game, private readonly host: FarmShopHost) {}

  clear() {
    this.layer.removeChildren().forEach((c) => c.destroy({ children: true }));
  }

  /** Курсор над грядкой в магазине: кнопки «Посадить»/«Продать» показываются на грядке под курсором. */
  hoverRidge(ridge: RidgeView) {
    if (this.host.mode() !== "shop") return;
    if (ridge.plant) {
      if (this.sellTarget === ridge) return;
      this.sellTarget = ridge;
    } else {
      if (this.plantTarget === ridge) return;
      this.plantTarget = ridge;
    }
    this.render();
  }

  setBuyTarget(key: string) {
    if (this.host.mode() !== "shop" || this.buyTarget === key) return;
    this.buyTarget = key;
    this.render();
  }

  render() {
    this.clear();
    for (const r of this.host.ridges()) r.setDay(this.host.mode() === "day");
    if (this.host.mode() !== "shop" || this.host.hasBouquets()) return;
    const t = this.rules.texts;
    const g = this.game;
    const price = (n: number) => fmt(t.shop.price, { price: n });
    const add = (b: Container, x: number, y: number) => {
      b.position.set(x, y);
      this.layer.addChild(b);
    };

    // грядки: «Посадить растение» только на одной (первой пустой) грядке; если денег не хватает ни на одно растение — красная (cant_buy)
    const broke = this.cantAffordSeed();
    const empty = this.host.ridges().filter((r) => !r.plant);
    const target = this.plantTarget && empty.includes(this.plantTarget) ? this.plantTarget : (empty[0] ?? null);
    this.plantTarget = target;
    const planted = this.host.ridges().filter((r) => r.plant);
    const seller = this.sellTarget && planted.includes(this.sellTarget) ? this.sellTarget : (planted[0] ?? null);
    this.sellTarget = seller;
    for (const r of this.host.ridges()) {
      if (r.place.plain) continue; // дерево-идол и ветки не продаются и не улучшаются за деньги
      const [ax, ay] = [r.x + r.anchorPoint[0], r.y + r.anchorPoint[1]];
      if (!r.plant) {
        if (r !== target) continue;
        if (broke) {
          const b = shopButton("medium", fmt(t.buttons.buy_veg ?? "Посадить\nрастение"), null, () => this.notEnough());
          b.setEnabled(false);
          add(b, ax, ay - 30);
          continue;
        }
        add(shopButton("medium", fmt(t.buttons.buy_veg ?? "Посадить\nрастение"), null, () => void this.chooseSeed(r)), ax, ay - 30);
        continue;
      }
      if (r !== seller) continue;
      const p = r.plant;
      const sell = shopButton("small", price(g.sellPrice(p.def.price_sell)), t.buttons.sell_veg ?? "Продать", () => void this.sellPlant(r));
      sell.scale.set(0.9);
      add(sell, ax, ay + 24);
    }

    // покупки: полупрозрачные объекты видны все, а кнопка «Купить» одна — у объекта под курсором (по умолчанию у первого)
    const buyables: { key: string; button: () => ShopButton; at: [number, number] }[] = [];
    const ghostOf = (key: string, ghost: Sprite) => {
      ghost.eventMode = "static";
      ghost.on("pointerover", () => this.setBuyTarget(key));
      this.layer.addChild(ghost);
    };

    // места под новые грядки (с 10-го дня, метка shop_ridges)
    if (g.hasMark("shop_ridges") && g.boughtRidges.length < (g.quests.saleCap ?? Infinity)) {
      this.rules.ridges_for_sale.forEach((place, i) => {
        if (g.boughtRidges.includes(i)) return;
        const ghost = image("ridge");
        ghost.anchor.set(0.5);
        ghost.alpha = 0.45;
        const cx = place.position[0] + place.dimensions[0] / 2;
        const cy = place.position[1] + place.dimensions[1] / 2;
        ghost.position.set(place.position[0] + Math.trunc(ghost.width / 2), place.position[1] + Math.trunc(ghost.height / 2));
        ghostOf(`ridge:${i}`, ghost);
        const cost = g.buyPrice(this.rules.prices.ridge);
        buyables.push({
          key: `ridge:${i}`,
          at: [cx, cy - 22],
          button: () => {
            const b = shopButton("small", price(cost), t.buttons.buy_ridge ?? "Купить", () => void this.buyRidge(i));
            b.setEnabled(g.gold >= cost);
            return b;
          },
        });
      });
    }

    // бочка (с 5-го дня), ящик (с 6-го), колодец (с 12-го)
    const nextBarrel = this.rules.water_storage[g.barrels];
    if (nextBarrel && g.hasMark("shop_barrel") && g.barrels < (g.quests.maxBarrels ?? Infinity)) {
      const ghost = image(nextBarrel.images?.[0] ?? "barrel");
      ghost.alpha = 0.4;
      ghost.position.set(...nextBarrel.position);
      ghostOf("barrel", ghost);
      const cost = g.buyPrice(nextBarrel.price);
      buyables.push({
        key: "barrel",
        // buy_barrel: смещение (10; 50) от объекта
        at: [nextBarrel.position[0] + 10 + 50, nextBarrel.position[1] + 50 + 30],
        button: () => {
          const b = shopButton("small", price(cost), t.buttons.buy_barrel ?? "Купить", () => this.buyStorage("barrels"));
          b.setEnabled(g.gold >= cost);
          return b;
        },
      });
    }
    const nextBox = this.rules.product_storage[g.boxes];
    if (nextBox && g.hasMark("shop_box") && g.boxes < (g.quests.maxBoxes ?? Infinity)) {
      const ghost = image(this.rules.box_image);
      ghost.alpha = 0.4;
      ghost.position.set(...nextBox.position);
      ghostOf("box", ghost);
      const cost = g.buyPrice(nextBox.price);
      buyables.push({
        key: "box",
        at: [nextBox.position[0] + 20 + 50, nextBox.position[1] + 35 + 30],
        button: () => {
          const b = shopButton("small", price(cost), t.buttons.buy_box ?? "Купить", () => this.buyStorage("boxes"));
          b.setEnabled(g.gold >= cost);
          return b;
        },
      });
    }
    const offer = wellOffer(this.rules, g);
    if (offer.canBuy && g.hasMark("shop_well")) {
      const cost = g.buyPrice(this.rules.well_items?.[offer.name]?.price ?? this.rules.well.price);
      buyables.push({
        key: "well",
        at: [this.rules.shop_positions.well[0] + 50, this.rules.shop_positions.well[1] + 30],
        button: () => {
          const b = shopButton("small", price(cost), t.buttons.buy_well ?? "Купить", () => this.buyWell());
          b.setEnabled(g.gold >= cost);
          return b;
        },
      });
    }
    for (const st of this.host.statues()) {
      const lv = this.rules.statues?.[st.kind]?.levels[g.statues[st.kind] ?? 0];
      const at = this.rules.shop_positions[st.kind];
      if (!lv || !at || !g.statueCanBuy(st.kind)) continue;
      const cost = g.buyPrice(lv.price);
      buyables.push({
        key: st.kind,
        at: [at[0] + 50, at[1] + 30],
        button: () => {
          const b = shopButton("small", price(cost), (t.buttons[`buy_${st.kind}`] ?? "Улучшить").trim(), () => this.buyStatue(st.kind));
          b.setEnabled(g.gold >= cost);
          return b;
        },
      });
    }
    const active = buyables.find((b) => b.key === this.buyTarget) ?? buyables[0];
    this.buyTarget = active?.key ?? null;
    if (active) add(active.button(), ...active.at);

    // «Купить Воду» (433; 32) и «Продать Цветы» (547; 86) — средние кнопки
    // нечего покупать (бочки полны) и нечего продавать (нет плодов и собранных букетов) — кнопок нет
    if (g.water < g.waterMax && g.quests.waterBuy !== false) {
      const water = shopButton("medium", fmt(t.buttons.shop_button_buy_water ?? "Купить\nВоду"), null, () => this.openBuyWater(), true);
      // в XML (433; 32), но «Начать День» сдвинута влево от часов и кнопка заходила бы под неё — «Купить Воду» сдвинута левее на 32 px
      add(water, this.rules.shop_positions.buy_water[0] + 50 - 32, this.rules.shop_positions.buy_water[1] + 30);
    }
    if (g.storageCount() > 0 || g.bouquets.orders.some((o) => o.placed.some(Boolean))) {
      const sell = shopButton("medium", fmt(t.buttons.shop_button_sell_prod ?? "Продать\nЦветы"), null, () => this.host.openBouquets(), true);
      add(sell, this.rules.shop_positions.sell_prod[0] + 50, this.rules.shop_positions.sell_prod[1] + 30);
    }
  }

  /** Подсказки обучения для экрана подготовки. */
  hints() {
    const g = this.game;
    const tut = this.host.tutorial();
    // пузыри магазина из exe (ShopScreenFarm 0x4acf50, 0x4ad4d0, 0x4adbb0): висят, пока игрок не сделал действие —
    // флаг «сделано» ставит само действие, а не показ (поэтому force: подсказка повторяется при каждом входе в магазин)
    const free = this.host.ridges().find((x) => !x.plant);
    if (free && !g.tutorial.includes("@first_vegetation")) tut.show("first_vegetation", free.x + free.anchorPoint[0], free.y + 10, true);
    if (g.storageCount() > 0 && !g.tutorial.includes("@sell_prod")) tut.show("sell_prod", this.rules.shop_positions.sell_prod[0] + 50, this.rules.shop_positions.sell_prod[1], true);
    if (g.tutorial.includes("@can_buy_water") && !g.tutorial.includes("@buy_water")) tut.show("buy_water", 0, 0, true);
    if (g.hasMark("shop_barrel") && this.rules.water_storage[g.barrels]) {
      const nb = this.rules.water_storage[g.barrels];
      // подсказка подсвечивает кнопку «Купить» — показываем её именно у этого объекта
      if (tut.show("barrel", nb.position[0] + 60, nb.position[1] + 60)) this.setBuyTarget("barrel");
    }
    if (g.hasMark("shop_box") && this.rules.product_storage[g.boxes]) {
      const nb = this.rules.product_storage[g.boxes];
      if (tut.show("box", nb.position[0] + 70, nb.position[1] + 40)) this.setBuyTarget("box");
    }
    if (g.hasMark("shop_ridges") && g.boughtRidges.length < Math.min(this.rules.ridges_for_sale.length, g.quests.saleCap ?? Infinity)) {
      const idx = this.rules.ridges_for_sale.findIndex((_, i) => !g.boughtRidges.includes(i));
      const free = this.rules.ridges_for_sale[idx];
      if (free && tut.show("new_ridge", free.position[0] + 24, free.position[1] + 4)) this.setBuyTarget(`ridge:${idx}`);
    }
    const well = this.host.well();
    if (g.hasMark("shop_well") && !g.well && tut.show("well", well.x + well.width / 2, well.y + well.height / 2)) this.setBuyTarget("well");
    // tutorial/<вид>: пузырь у статуи, пока её можно купить (baloon_pos из properties_ru.xml)
    for (const st of this.host.statues()) {
      const at = STATUE_BALLOONS[st.kind];
      if (at && !g.statues[st.kind] && g.statueCanBuy(st.kind) && tut.show(st.kind, ...at)) this.setBuyTarget(st.kind);
    }
  }

  /** До открытия магазина ограничен ассортимент первой фермы, где растёт стартовый цветок. */
  private availableSeeds() {
    const g = this.game;
    return g.loc === 1 && !g.hasMark("shop_vegetation")
      ? g.seeds.filter((seed) => this.rules.start.vegetations.includes(seed))
      : g.seeds;
  }

  /** Денег не хватает ни на одно из доступных растений. */
  cantAffordSeed() {
    const g = this.game;
    return g.gold < Math.min(...this.availableSeeds().map((s) => g.buyPrice(this.rules.vegetations[s].price_buy)));
  }

  notEnough() {
    toast(this.host.ui(), this.rules.texts.desc.not_enough_money ?? "Недостаточно денег");
  }

  /** Выбор растения для пустой грядки из доступных семян локации. */
  async chooseSeed(r: RidgeView) {
    const t = this.rules.texts;
    const g = this.game;
    const content = new Container();
    const step = 150;
    let close: (v: string) => void = () => {};
    const seeds = this.availableSeeds();
    seeds.forEach((seed, i) => {
      const def = this.rules.vegetations[seed];
      const card = new Container();
      const pic = image(seed);
      pic.anchor.set(0.5, 1);
      pic.scale.set(Math.min(1, 100 / pic.texture.height));
      pic.y = 100;
      const cost = g.buyPrice(def.price_buy);
      const ok = g.gold >= cost;
      const btn = shopButton("medium", fmt(t.shop.buy_veg_buy, { vegetation_name: t.names[seed] ?? seed, price: cost }), null, () => {
        if (!ok) return this.notEnough();
        close(seed);
      });
      btn.setEnabled(ok);
      btn.y = 140;
      card.addChild(pic, btn);
      card.x = (i - (seeds.length - 1) / 2) * step;
      content.addChild(card);
    });
    const chosen = await dialog(this.host.ui(), {
      offsetX: 30,
      title: fmt(t.shop.buy_vegetation ?? "Купить растение"),
      content,
      buttons: [{ text: t.buttons.cancel ?? "Отмена", value: "cancel" }],
      width: 560,
      bind: (fn) => (close = fn),
    });
    if (!this.rules.vegetations[chosen] || !g.buySeed(chosen)) return;
    r.setPlant(chosen);
    audio.play("vegetation_buy");
    // exe 0x465c30: покупка растения ставит метку first_vegetation и ставит в очередь подсказку «Начать День»
    // (подсказка с затемнением, такие показываются один раз — флаг по имени в 0x4409c0)
    this.host.markTutorial("@first_vegetation");
    this.host.tutorial().show("start_day", 630, 70);
    this.host.afterPurchase();
  }

  async sellPlant(r: RidgeView) {
    const t = this.rules.texts;
    const p = r.plant!;
    const name = t.names[p.name] ?? p.name;
    const cost = this.game.sellPrice(p.def.price_sell);
    const res = await dialog(this.host.ui(), {
      offsetX: 30,
      body: fmt(t.desc.apply_sell_vegetation, { vegetation_name: name }) + `\n${fmt(t.shop.sell_item_price, { price: cost })}`,
      buttons: [{ text: t.buttons.yes ?? "Да", value: "ok" }, { text: t.buttons.no ?? "Нет", value: "no" }],
    });
    if (res !== "ok") return;
    this.game.sellPlant(p.name);
    r.clearPlant();
    audio.play("vegetation_sell");
    this.host.afterPurchase();
  }

  private async buyRidge(i: number) {
    const t = this.rules.texts;
    const price = this.game.buyPrice(this.rules.prices.ridge);
    if (this.game.gold < price) return this.notEnough();
    const res = await dialog(this.host.ui(), {
      offsetX: 30,
      body: `${fmt(t.desc.apply_buy_ridge)}\n${fmt(t.shop.buy_item_price, { price })}`,
      buttons: [{ text: t.buttons.yes ?? "Да", value: "ok" }, { text: t.buttons.no ?? "Нет", value: "no" }],
    });
    if (res !== "ok") return;
    if (!this.game.buyRidge(i)) return;
    this.host.addRidge(this.rules.ridges_for_sale[i]);
    audio.play("ridge_install");
    this.host.afterPurchase();
  }

  private buyStorage(kind: "barrels" | "boxes") {
    if (!this.game.buyStorage(kind)) return this.notEnough();
    audio.play(kind === "barrels" ? "bochka_buy" : "box_buy");
    this.host.renderStorages();
    this.host.afterPurchase();
  }

  /** Статуя видна, когда куплена; пока её можно купить — между днями полупрозрачна (exe 0x4fe260). */
  syncStatues() {
    for (const st of this.host.statues()) {
      const level = this.game.statues[st.kind] ?? 0;
      if (level > 0) {
        if (this.statueShown[st.kind] !== level) st.setLevel(level);
        this.statueShown[st.kind] = level;
        st.visible = true;
        st.alpha = 1;
        continue;
      }
      this.statueShown[st.kind] = 0;
      st.visible = this.host.mode() === "shop" && this.game.statueCanBuy(st.kind);
      st.alpha = 0.5;
      if (st.visible) st.showGhost(1);
    }
  }

  private buyStatue(kind: string) {
    if (!this.game.nextStatue(kind)) return;
    if (!this.game.buyStatue(kind)) return this.notEnough();
    audio.play("well_buy");
    this.syncStatues();
    this.host.renderStorages();
    this.host.afterPurchase();
  }

  private buyWell() {
    if (!wellOffer(this.rules, this.game).canBuy) return;
    if (!this.game.buyWell()) return this.notEnough();
    this.host.syncWell();
    audio.play("well_buy");
    this.host.renderStorages();
    this.host.afterPurchase();
  }

  /** Окно «Покупка воды» (controls/buy_water): литр или «Заполнить Все», цена за литр с умением «торговля». */
  private openBuyWater() {
    this.host.markTutorial("@buy_water"); // exe 0x4ae846: нажали «Купить воду» — пузырь buy_water больше не нужен
    // пергамент окна — из первой «Фермы Айрис» (water_paper.webp, 722×334): в «Цветке Стихий» у controls/buy_water своей картинки нет
    void loadImages(["water_paper"]).then(() => this.buildBuyWater());
  }

  private buildBuyWater() {
    const t = this.rules.texts;
    const g = this.game;
    const layer = new Container();
    layer.label = "modal";
    const shade = new Graphics().rect(0, 0, W, H).fill({ color: 0x000000, alpha: 0.4 });
    shade.eventMode = "static";
    layer.addChild(shade);
    const box = new Container();
    layer.addChild(box);
    this.host.ui().addChild(layer);
    // как в первой игре: пергамент 470×330 правее панели, чёрные заголовок и строки, «Вода: N / M» синим,
    // три кнопки столбиком с золотым шрифтом (стиль normal)
    const roll = image("water_paper");
    roll.width = 470;
    roll.height = 330;
    roll.x = -235;
    box.addChild(roll);
    box.position.set(W / 2 + 30, 120);
    const ink = COLOR.black;
    const title = pop(t.buy_water.title ?? "Покупка воды", "BritannicBold14", ink, { align: "center", scale: 1.2 });
    title.position.set(0, 46);
    const desc = pop(t.buy_water.desc ?? "", "BritannicBold14", ink, { align: "center", wrap: 420 });
    desc.position.set(0, 80);
    const water = pop("", "BritannicBold14", rgb(60, 60, 160), { align: "center" });
    water.position.set(0, 110);
    const priceLabel = pop("", "BritannicBold14", ink, { align: "center" });
    priceLabel.position.set(0, 136);
    box.addChild(title, desc, water, priceLabel);
    const close = () => {
      layer.destroy({ children: true });
      this.host.afterPurchase();
    };
    const refresh = () => {
      water.text = fmt(t.buy_water.water, { current: g.water, total: g.waterMax });
      const price = g.buyPrice(this.rules.prices.water);
      priceLabel.text = fmt(t.buttons.water_price, { price });
    };
    const buy = (n: number) => {
      const k = g.buyWater(n);
      if (k <= 0) return g.gold < g.waterPrice ? this.notEnough() : toast(layer, "Бочки полны", W / 2, 300);
      audio.play(n > 1 ? "buy_water_all" : "buy_water");
      g.changed();
      refresh();
      this.host.renderStorages();
      // кнопка «Купить Воду» на ферме исчезает сразу, как только бочки полны
      this.render();
      // бочки полны — окно покупки закрывается само, как в оригинале
      if (g.water >= g.waterMax) close();
    };
    // кнопки как в первой игре: шрифт rubius_24, золотой 250;190;100, при наведении светлее
    const gold = (text: string, y: number, fn: () => void) => {
      const b = pop(text, "rubius_24", COLOR.normal, { align: "center" });
      b.anchor.set(0.5, 0.5);
      b.position.set(0, y);
      b.eventMode = "static";
      b.cursor = "pointer";
      b.on("pointerover", () => b.setColor(COLOR.normalActive));
      b.on("pointerout", () => b.setColor(COLOR.normal));
      b.on("pointertap", fn);
      return b;
    };
    box.addChild(
      gold(t.buttons.buy_water ?? "Купить литр воды", 180, () => buy(1)),
      gold(t.buttons.buy_water_all ?? "Заполнить Все", 214, () => buy(1e9)),
      gold(t.buttons.buy_water_exit ?? "Закрыть", 248, close),
    );
    shade.on("pointertap", close);
    refresh();
  }
}
