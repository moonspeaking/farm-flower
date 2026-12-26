// Комната трофеев и окно награды.
import { Container, Graphics, Rectangle } from "pixi.js";
import type { Rules } from "../rules";
import { COLOR, drawTooltip, H, hasImage, image, loadImages, pop, textButton, unloadImages, W } from "../ui";
import { shade } from "./common";

/** Картинки награды: ступень 0 — пустое место, дальше — полученные; _o — с подсветкой под курсором. */
function trophyImages(rules: Rules, name: string, level: number) {
  const def = rules.trophies?.[name];
  const lv = Math.min(level, (def?.images ?? 1) - 1);
  return { lv, normal: `tr_${name}_${lv}`, over: `tr_${name}_${lv}_o` };
}

/** Картинки наград: обычные обязательны, подсвеченные есть не у всех ступеней — отсутствующие молча пропускаются. */
async function loadTrophyImages(rules: Rules) {
  const defs = Object.entries(rules.trophies ?? {});
  await loadImages(defs.flatMap(([name, d]) => Array.from({ length: d.images }, (_, i) => `tr_${name}_${i}`)));
  await Promise.all(defs.flatMap(([name, d]) => Array.from({ length: d.images }, (_, i) => loadImages([`tr_${name}_${i}_o`]).catch(() => undefined))));
}

/**
 * Комната трофеев (trophy_room_screen): фон trophy_room_back, награды на местах из medals (position/dimensions),
 * неполученные — пустые места ступени 0. Под курсором награда подсвечивается (_overed) и рядом с курсором
 * показывается тултип с описанием (exe 0x7d4200: виджету ставится тултип 0x7d3950, стиль root/tooltip —
 * рамка 2, отступы 5; текст из root/medals/@<имя>_<ступень>). Узел <trophy_room_rect> из XML exe не читает
 * вовсе (его строки нет в бинаре, медали — фиксированный список из 12, см. docs/TODO_LOC1.md) — в порту
 * он тоже не используется.
 * «Назад» — back (358; 567).
 */
export async function trophyRoomScreen(parent: Container, rules: Rules, levels: Record<string, number>, onClose: () => void) {
  await loadImages(["trophy_back"]);
  await loadTrophyImages(rules);
  const layer = new Container();
  layer.addChild(image("trophy_back"));
  // тултип с описанием: бокс data/tooltip/tooltip.png (рамка 2 + отступы 5, шрифт Dialog из root/tooltip/font);
  // цвета — пиксели текстуры: тёмно-зелёная заливка 17;102;21 (альфа 225), чёрная обводка 1 px и углы 2×2
  const tip = new Container();
  tip.visible = false;
  const tipBg = new Graphics();
  const tipText = pop("", "Dialog", COLOR.white, { wrap: 240 });
  tip.addChild(tipBg, tipText);
  const setTip = (text: string) => {
    tipText.text = text;
    if (text) drawTooltip(tipBg, tipText);
    else tipBg.clear();
    tip.visible = !!text;
  };
  const moveTip = (x: number, y: number) => {
    tip.position.set(Math.min(x + 12, W - tipText.textWidth - 15), Math.min(y + 20, H - tipText.textHeight - 15));
  };
  const medals = rules.texts.medals ?? {};
  for (const [name, def] of Object.entries(rules.trophies ?? {})) {
    const { lv, normal, over } = trophyImages(rules, name, levels[name] ?? 0);
    const holder = new Container();
    const base = image(normal);
    holder.addChild(base);
    holder.position.set(def.position[0], def.position[1]);
    holder.eventMode = "static";
    holder.hitArea = new Rectangle(0, 0, base.width, base.height);
    const hover = tryImage(over);
    if (hover) {
      hover.visible = false;
      holder.addChild(hover);
    }
    holder.on("pointerover", () => {
      if (hover) hover.visible = true;
      setTip((medals[`${name}_${lv}`] ?? "").replace(/\\n/g, "\n"));
    });
    holder.on("globalpointermove", (e) => moveTip(e.global.x, e.global.y));
    holder.on("pointerout", () => {
      if (hover) hover.visible = false;
      setTip("");
    });
    layer.addChild(holder);
  }
  layer.addChild(tip); // тултип поверх всех медалей
  const back = textButton(rules.texts.buttons.back ?? "Назад", () => {
    layer.destroy({ children: true });
    onClose();
    void unloadImages(rules.lazy_images.trophy);
  });
  back.position.set(W / 2, 580);
  layer.addChild(back);
  parent.addChild(layer);
}

function tryImage(name: string) {
  try {
    return hasImage(name) ? image(name) : null;
  } catch {
    return null;
  }
}

/** «Вы получили награду!» (medal_header_text): медаль новой ступени и её описание; закрывается щелчком. */
export async function trophyAwardPopup(parent: Container, rules: Rules, name: string, level: number) {
  const { normal } = trophyImages(rules, name, level);
  await loadImages([normal]);
  const layer = new Container();
  layer.label = "trophy-award";
  // на голой ферме награда «висела в воздухе», а белый текст сливался с травой — кладём её на свиток dialog_roll, как окна сообщений
  layer.addChild(shade());
  const box = new Container();
  box.position.set(Math.round((W - 798) / 2), Math.round((H - 531) / 2));
  box.addChild(image("dialog"));
  const cx = 798 / 2;
  const header = pop(rules.texts.medal_header || "Вы получили награду!", "Dialog2", COLOR.black, { align: "center", wrap: 650 });
  header.anchor.set(0.5, 0.5);
  header.position.set(cx, 114);
  const medal = image(normal);
  medal.anchor.set(0.5, 0.5);
  medal.position.set(cx, 181);
  const medalText = rules.texts.medals?.[`${name}_${Math.min(level, (rules.trophies?.[name]?.images ?? 1) - 1)}`] ?? "";
  const text = pop(medalText.replace(/\\n/g, "\n"), "Dialog", COLOR.black, { align: "center", wrap: 560 });
  text.anchor.set(0.5, 0);
  text.position.set(cx, 235);
  await new Promise<void>((resolve) => {
    const ok = textButton(rules.texts.buttons.ok ?? "OK", () => {
      layer.destroy({ children: true });
      resolve();
    });
    ok.position.set(618, 360);
    box.addChild(header, medal, text, ok);
    layer.addChild(box);
    parent.addChild(layer);
  });
  await unloadImages([normal]);
}

// ---------------------------------------------------------------- выбор сложности

