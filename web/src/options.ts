// Настройки игры (музыка, звук, подсказки и т. д.): хранятся отдельно от сохранений.
import { localStore, readJson, writeJson, type SaveStore } from "./storage";

const OPTIONS_KEY = "iris-flower-options";

export interface Options {
  music: number;
  sound: number;
  warnings: boolean;
  /** Окно с итогами дня после «Закончить День» (в оригинале его нет). */
  dayStats: boolean;
  /** Звёздочки у счётчиков панели, когда значение меняется. */
  sparkles: boolean;
  /** «Широкий экран»: игра растягивается на всё окно, как в оригинале (картинка при этом искажается); выключено — поля 4:3. */
  wide: boolean;
}

export function loadOptions(store: SaveStore = localStore): Options {
  const def: Options = { music: 0.5, sound: 0.7, warnings: true, dayStats: false, sparkles: false, wide: false };
  const saved = readJson<Partial<Options>>(store, OPTIONS_KEY, {}, (v): v is Partial<Options> => typeof v === "object" && v !== null);
  return { ...def, ...saved };
}

export function saveOptions(o: Options, store: SaveStore = localStore): void {
  writeJson(store, OPTIONS_KEY, o);
}
