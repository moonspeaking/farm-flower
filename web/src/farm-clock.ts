// Часы дня и значок погоды на ферме: большие часы со стрелкой днём и малое окно погоды между днями.
import { Container, Sprite } from "pixi.js";
import { image, tex } from "./ui";

/** controls/time из properties: углы стрелки дня (рад.), положение картинки и точка вращения в ней. */
const CLOCK_ANGLE = [0, 1.57];
const CLOCK_POS = [20, 2];
const CLOCK_PIVOT = [85, 7];

export type WeatherKind = "normal" | "rain" | "sun";

export class FarmClock {
  private readonly big = new Container();
  private readonly small = new Container();
  private readonly pointer: Sprite;
  private readonly weatherIcon: Sprite;
  private readonly weatherIconSmall = new Sprite();

  constructor() {
    const clock = this.big;
    clock.addChild(image("clock_back"));
    this.pointer = image("clock_pointer");
    // стрелка: rotate_pos 20; 2 и rotate_center 85; 7 из controls/time — вращение вокруг (105; 9) элемента (0x4b02d0)
    this.pointer.anchor.set(CLOCK_PIVOT[0] / this.pointer.texture.width, CLOCK_PIVOT[1] / this.pointer.texture.height);
    this.pointer.position.set(CLOCK_POS[0] + CLOCK_PIVOT[0], CLOCK_POS[1] + CLOCK_PIVOT[1]);
    // значок погоды прижат к правому верхнему углу элемента (0x4b0b70: x = ширина − ширина картинки, y = 0)
    this.weatherIcon = image("weather_normal");
    this.weatherIcon.position.set(111 - this.weatherIcon.width, 0);
    clock.addChild(this.pointer, this.weatherIcon, image("clock_fore"));
    clock.position.set(689, 0);
    // exe 0x58b5e0: флаг «малые часы» (+0x28) ставится при создании фермы (0x584cb6) и больше не снимается:
    // в оригинале всегда рисуются только small_back, значок погоды и small_fore (справа вплотную к краю, y = 0)
    clock.visible = true;
    const sb = image("weather_back");
    sb.x = 111 - sb.width - 51;
    const sf = image("weather_fore");
    sf.x = 111 - sf.width - 51;
    this.small.addChild(sb, this.weatherIconSmall, sf);
    this.small.position.set(689 + 51, 0);
    this.setWeather("normal");
  }

  /** Добавить часы в слой фермы (порядок: поверх кнопок). */
  addTo(layer: Container) {
    layer.addChild(this.big, this.small);
  }

  /** Днём — большие часы со стрелкой, вне дня — малое окно погоды. */
  setDayMode(day: boolean) {
    this.big.visible = day;
    this.small.visible = !day;
  }

  /** Значок погоды (weather_normal / weather_rain / weather_sun). */
  setWeather(weather: WeatherKind) {
    const name = weather === "normal" ? "weather_normal" : `weather_${weather}`;
    this.weatherIcon.texture = tex(name);
    this.weatherIcon.x = 111 - this.weatherIcon.width;
    this.weatherIconSmall.texture = tex(name);
    this.weatherIconSmall.position.set(111 - this.weatherIconSmall.width - 51, 0);
  }

  /** Стрелка часов: доля прошедшего дня 0…1 (0 — начало, 1 — конец, верхняя половина циферблата). */
  setDayFraction(frac: number) {
    this.pointer.rotation = CLOCK_ANGLE[0] - (CLOCK_ANGLE[1] - CLOCK_ANGLE[0]) * (1 - frac);
  }

  /** Стрелка в начале дня (подготовка к дню). */
  resetDay() {
    this.pointer.rotation = CLOCK_ANGLE[0];
  }
}
