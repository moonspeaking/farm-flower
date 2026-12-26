// Общий слой хранения «ключ → строка»: localStorage в браузере и память в тестах.
// Через него работают сохранения игры, профили, настройки, рекорды и PWA-подсказка.

/** Порт хранилища: методы могут бросать (переполнение квоты, приватный режим) — вызывающий ловит. */
export interface SaveStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/** Браузерный localStorage; отсутствие или запрет хранилища превращает чтение в пустое. */
export const localStore: SaveStore = {
  get(key) {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  set(key, value) {
    localStorage.setItem(key, value);
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      // нечего удалять
    }
  },
};

/** Хранилище в памяти для тестов и изолированных сессий. */
export class MemoryStore implements SaveStore {
  readonly data = new Map<string, string>();
  private readonly onGet?: (key: string) => void;

  constructor(initial?: Record<string, string>, onGet?: (key: string) => void) {
    if (initial) for (const [k, v] of Object.entries(initial)) this.data.set(k, v);
    this.onGet = onGet;
  }

  get(key: string): string | null {
    this.onGet?.(key);
    return this.data.get(key) ?? null;
  }

  set(key: string, value: string): void {
    this.data.set(key, value);
  }

  remove(key: string): void {
    this.data.delete(key);
  }
}

/** Ручных слотов сохранения у игрока (save_game: slot_0…slot_4), как в оригинале. */
export const SAVE_SLOTS = 5;

/** Ключ сохранения игрока: base — версия формата («iris-flower-save-v4»). */
export function saveKey(base: string, id: string): string {
  return `${base}:${id}`;
}

/** Ключ ручного слота сохранения (1…SAVE_SLOTS): автосохранение лежит в saveKey, слоты — рядом. */
export function slotKey(base: string, id: string, slot: number): string {
  return `${base}:${id}:slot${slot}`;
}

/** Безопасно прочитать JSON; при отсутствии, ошибке разбора или форме, не прошедшей valid, вернуть fallback. */
export function readJson<T>(store: SaveStore, key: string, fallback: T, valid?: (value: unknown) => value is T): T {
  try {
    const raw = store.get(key);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (valid && !valid(parsed)) return fallback;
    return parsed as T;
  } catch {
    return fallback;
  }
}

/** Безопасно записать JSON; false — хранилище не приняло (квота, запрет). */
export function writeJson(store: SaveStore, key: string, value: unknown): boolean {
  try {
    store.set(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
