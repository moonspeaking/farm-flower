// Ручной тик AnimatedSprite по игровому времени (секунды), а не по глобальному Ticker Pixi.
// Нужен, чтобы анимации замирали на паузе и шли с игровым dt; объект Ticker переиспользуется без создания на кадр.
import { type AnimatedSprite, Ticker } from "pixi.js";

const manualTicker = new Ticker();

/** Продвинуть анимацию на dt секунд (внутри AnimatedSprite.update ждёт deltaTime в кадрах 60 FPS). */
export function advanceSprite(sprite: AnimatedSprite, dtSeconds: number): void {
  manualTicker.deltaTime = dtSeconds * 60;
  sprite.update(manualTicker);
}
