// Ёмкости с наполнением (бочка воды, ящик плодов, ведро колодца) и раскладка общего запаса по ним.
import { Container, Sprite, Texture } from "pixi.js";
import { context2d } from "./canvas";
import { image, tex } from "./ui";

/**
 * Ёмкость с наполнением, 0x40d110: картинка содержимого сдвигается вниз на
 * round((1 − доля) · progress_height) пикселей и показывается только там, где альфа маски непрозрачна.
 */
export class Filled extends Container {
  private readonly fill: Sprite;
  private readonly cache = new Map<number, Texture>();
  /** Ключ порядка рисования на ферме; по умолчанию — нижний край картинки. */
  sortKey: number | null = null;

  get depth() {
    return this.sortKey ?? this.y + this.height;
  }

  constructor(base: string, private readonly content: string, private readonly holeName: string, private readonly fillDepth: number) {
    super();
    this.fill = new Sprite();
    this.addChild(image(base), this.fill);
  }

  /** Содержимое, сдвинутое на shift пикселей вниз и обрезанное альфой маски (кадры собираем один раз на сдвиг). */
  private frame(shift: number) {
    let t = this.cache.get(shift);
    if (!t) {
      const c = tex(this.content);
      const cv = document.createElement("canvas");
      cv.width = c.width;
      cv.height = c.height;
      const g = context2d(cv);
      g.drawImage(c.source.resource as CanvasImageSource, 0, shift);
      g.globalCompositeOperation = "destination-in";
      g.drawImage(tex(this.holeName).source.resource as CanvasImageSource, 0, 0);
      t = Texture.from(cv);
      this.cache.set(shift, t);
    }
    return t;
  }

  set level(k: number) {
    const shift = Math.floor((1 - Math.max(0, Math.min(1, k))) * this.fillDepth + 0.5);
    // при сдвиге на всю глубину exe ничего не копирует — содержимого не видно
    this.fill.visible = shift < this.fillDepth;
    if (this.fill.visible) this.fill.texture = this.frame(shift);
  }
}

/** Доля общего запаса по ёмкостям (0x443ee0): каждая берёт равную часть, заполняются по порядку. */
export function spread(list: Filled[], total: number) {
  const share = 1 / list.length;
  let rest = total;
  for (const f of list) {
    f.level = rest <= share ? rest / share : 1;
    rest -= share;
    if (rest < 0.0001) rest = 0;
  }
}
