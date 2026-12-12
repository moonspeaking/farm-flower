// Курсоры оригинала (public/cursors): горячая точка — минус offset из properties_ru.xml → cursors.
import type { Application } from "pixi.js";

const HOTSPOTS: Record<string, [number, number]> = {
  attack: [34, 32],
  buy: [40, 17],
  gather_product: [9, 7],
  normal: [8, 7],
  pour: [38, 37],
  sell: [40, 17],
  talk: [29, 20],
};

/** Регистрирует игровые курсоры при запуске. */
export function installCursors(app: Application) {
  const styles = app.renderer.events.cursorStyles;
  for (const [name, [x, y]] of Object.entries(HOTSPOTS)) {
    styles[name] = `url(cursors/${name}.png) ${x} ${y}, ${name === "normal" ? "default" : "pointer"}`;
  }
  styles.default = styles.normal;
  // у кнопок и перетаскиваемых цветов в оригинале своего курсора нет — обычная стрелка, а не системная белая рука
  styles.pointer = styles.normal;
  styles.grab = styles.normal;
}
