// Комиксы между локациями и концовки.
import { Container, Graphics } from "pixi.js";
import type { Rules } from "../rules";
import { COLOR, H, image, loadImages, pop, roundButton, textButton, unloadImages, W } from "../ui";

/**
 * Подпись под комиксом: description из properties_*.xml, чёрным шрифтом Dialog (root/font/default_text).
 * Текст рисуется в натуральную величину 1:1 (масштабирование растровых глифов делало их жирными и мутными).
 * Межстрочный интервал берётся из файла шрифта dialog.txt: height 16 + line spacing offset −5 = 11 px.
 * Координаты и ширина переноса — как в XML (все подписи при этом помещаются над нижним краем экрана).
 */
const COMIC_TEXT: Record<string, { x: number; y: number; width: number }> = {
  "1": { x: 29, y: 539, width: 600 },
  "2": { x: 27, y: 537, width: 600 },
  "3": { x: 29, y: 539, width: 600 },
  "4": { x: 22, y: 531, width: 600 },
  "5": { x: 21, y: 529, width: 600 },
  win_var_1: { x: 10, y: 518, width: 620 },
  win_var_2: { x: 7, y: 505, width: 630 },
};
/** Межстрочный интервал Dialog: LayerSetLineSpacingOffset −5 при высоте строки 16. */
const COMIC_LINE_OFFSET = -5;
const COMIC_TEXT_BOTTOM = 592;

export function comicsCaption(rules: Rules, key: string) {
  const text = (rules.texts.comics?.[key] ?? "").replace(/\\n/g, "\n");
  const layout = COMIC_TEXT[key] ?? COMIC_TEXT["1"];
  // Нижний правый угол занимает кнопка продолжения.
  const x = Math.max(16, layout.x);
  const y = Math.max(518, layout.y);
  const width = Math.min(layout.width, 602 - x);
  const label = pop(text, "Dialog", COLOR.black, {
    wrap: width, maxDisplayWidth: width, lineOffset: COMIC_LINE_OFFSET,
  });
  const bounds = label.getLocalBounds();
  label.scale.set(Math.min(1, (COMIC_TEXT_BOTTOM - y) / Math.max(1, bounds.height)));
  label.position.set(x - bounds.x * label.scale.x, y - bounds.y * label.scale.y);
  return label;
}

/** Страница комикса целиком остаётся на экране до нажатия «Продолжить». */
export async function comicsScreen(parent: Container, rules: Rules, key: string, registerClose?: (close: () => void) => void): Promise<void> {
  await loadImages([`comics_${key}`]);
  return new Promise((resolve) => {
    const layer = new Container();
    layer.label = "comic";
    /** Закрытие извне (переход в другую сцену): убираем слой и завершаем обещание, иначе очередь комиксов встанет. */
    const close = () => {
      if (layer.destroyed) return;
      layer.destroy({ children: true });
      void unloadImages([`comics_${key}`]);
      resolve();
    };
    registerClose?.(close);
    layer.addChild(new Graphics().rect(0, 0, W, H).fill(0x000000));
    layer.addChild(image(`comics_${key}`), comicsCaption(rules, key));
    layer.eventMode = "static";
    const ok = roundButton(rules.texts.buttons_menu.continue_game || "Продолжить", close);
    ok.position.set(611 + 103, 517 + 99);
    // подложка перевёрнута (ободок снизу), подпись лежит в видимой части экрана — как у вступительного комикса
    ok.children[0].rotation = Math.PI;
    // подпись — как у first_comics/ok (кнопка menu_small, золотой шрифт меню), а не белая TC4_16 с масштабом
    ok.children[1].visible = false;
    const label = textButton(rules.texts.buttons_menu.continue_game || "Продолжить", close, "menuSmall");
    label.position.set(0, -36);
    ok.addChild(label);
    layer.addChild(ok);
    parent.addChild(layer);

  });
}

