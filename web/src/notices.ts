// Уведомления об особых умениях, брызги воды и погода на ферме.
import { Container, Graphics } from "pixi.js";
import { defaultRandom } from "./rng";
import type { Weather } from "./state";
import { COLOR, image, pop, W, H } from "./ui";

/**
 * Лист «особое умение улучшено» (game_screen/special_skill_up): выезжает сверху на (103; −5),
 * 278×132, текст в (26; 18) 225×65, полоска прогресса к следующему уровню в (98; 83).
 */
export function skillNotice(parent: Container, text: string, have: number, next: number, color: number) {
  const box = new Container();
  box.addChild(image("paper_sheet"));
  // «Цветок Стихий»: текст (27; 17) 225×65 шрифтом stat_control_1 белым
  const label = pop(text, "stat_control_fonts_1", COLOR.white, { align: "center", wrap: 225, lineOffset: -4 });
  label.position.set(27 + 225 / 2, 17);
  box.addChild(label);
  const back = image("special_back");
  back.position.set(98, 83);
  box.addChild(back);
  const k = next > 0 ? Math.min(1, have / next) : 1;
  box.addChild(new Graphics().roundRect(98 + 6, 83 + 6, 68 * k, 11, 4).fill(color));
  box.position.set(103 + 60, -140);
  parent.addChild(box);
  let t = 0;
  const tick = () => {
    t += 1 / 60;
    // выезд за 0,5 с, пауза 3,5 с, уход за 0,5 с
    const k2 = t < 0.5 ? t / 0.5 : t < 4 ? 1 : Math.max(0, 1 - (t - 4) / 0.5);
    box.y = -140 + 135 * k2;
    if (t >= 4.5) return void box.destroy({ children: true });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Капли воды, разлетающиеся при поливе (частицы water-changes в оригинале — файл .psi). */
export function splash(parent: Container, x: number, y: number) {
  const drops = Array.from({ length: 9 }, () => ({
    g: new Graphics().circle(0, 0, 2 + defaultRandom() * 2).fill({ color: 0x6fb8ff, alpha: 0.9 }),
    vx: (defaultRandom() - 0.5) * 140,
    vy: -90 - defaultRandom() * 70,
  }));
  for (const d of drops) {
    d.g.position.set(x, y);
    parent.addChild(d.g);
  }
  let t = 0;
  const tick = () => {
    t += 1 / 60;
    for (const d of drops) {
      d.vy += 360 / 60;
      d.g.x += d.vx / 60;
      d.g.y += d.vy / 60;
      d.g.alpha = Math.max(0, 1 - t / 0.7);
    }
    if (t >= 0.7) return void drops.forEach((d) => d.g.destroy());
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Погода дня: дождь рисуется падающими штрихами. Оттенка на весь экран у оригинала нет — цвета фона остаются как в файле. */
export class WeatherFx extends Container {
  private weather: Weather = "normal";
  private readonly streaks: { x: number; y: number; v: number }[] = [];
  private readonly g = new Graphics();
  private readonly layer = new Graphics();

  constructor() {
    super();
    for (let i = 0; i < 90; i++) this.streaks.push({ x: defaultRandom() * W, y: defaultRandom() * H, v: 420 + defaultRandom() * 240 });
    this.addChild(this.layer, this.g);
    this.eventMode = "none";
  }

  set(w: Weather) {
    this.weather = w;
    this.layer.clear();
    this.g.clear();
  }

  update(dt: number) {
    if (this.weather !== "rain") return;
    this.g.clear();
    for (const s of this.streaks) {
      s.y += s.v * dt;
      s.x -= s.v * 0.18 * dt;
      if (s.y > H) [s.y, s.x] = [-10, defaultRandom() * (W + 120)];
      this.g.moveTo(s.x, s.y).lineTo(s.x - 3, s.y + 14).stroke({ color: 0xcfe4ff, width: 1.2, alpha: 0.6 });
    }
  }
}
