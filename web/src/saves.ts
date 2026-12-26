// Хранилище сохранений: чтение/запись по ключам, метаданные слотов и совместимость со старыми форматами.
// Доменный код (Game) не обращается к localStorage напрямую — только через порт SaveStore из storage.ts.
import { saveKey, SAVE_SLOTS, slotKey, type SaveStore } from "./storage";
import type { Difficulty } from "./state";

export { localStore, MemoryStore, SAVE_SLOTS, saveKey, slotKey, type SaveStore } from "./storage";

/** Текущая версия формата сохранения (нормализованная, без легаси-полей). */
export const SAVE_VERSION = 4;
/** Ключ текущих сохранений. */
export const SAVE_KEY = "iris-flower-save-v4";
/** Старые ключи сохранений (только чтение и миграция). */
export const LEGACY_SAVE_KEYS = ["iris-flower-save-v3", "iris-flower-save-v2"] as const;

export interface SlotInfo {
  day: number;
  difficulty: Difficulty;
  at: number;
}

/** Ключи автосохранения от новых к старым. */
const autosaveKeys = (profile: string) => [saveKey(SAVE_KEY, profile), ...LEGACY_SAVE_KEYS.map((base) => saveKey(base, profile))];
/** Ключи ручного слота от новых к старым (в v2 ручных слотов не было). */
const slotKeys = (profile: string, slot: number) =>
  [SAVE_KEY, ...LEGACY_SAVE_KEYS].slice(0, 2).map((base) => slotKey(base, profile, slot));

/** Сырой JSON автосохранения или ручного слота: сначала текущий формат, затем старые ключи. */
export function readSaveRaw(store: SaveStore, profile: string, slot: number | null): string | null {
  const keys = slot === null ? autosaveKeys(profile) : slotKeys(profile, slot);
  for (const key of keys) {
    const raw = store.get(key);
    if (raw !== null) return raw;
  }
  return null;
}

/** Запись JSON в автослот или ручной слот текущего формата; false — хранилище не приняло (квота, запрет). */
export function writeSaveRaw(store: SaveStore, profile: string, slot: number | null, json: string): boolean {
  try {
    store.set(slot === null ? saveKey(SAVE_KEY, profile) : slotKey(SAVE_KEY, profile, slot), json);
    return true;
  } catch {
    return false;
  }
}

/** Есть ли автосохранение у игрока (файл может быть повреждён — это проверит загрузка). */
export function hasAutosave(store: SaveStore, profile: string): boolean {
  return autosaveKeys(profile).some((key) => store.get(key) !== null);
}

/** Есть ли хоть один занятый ручной слот. */
export function hasManualSave(store: SaveStore, profile: string): boolean {
  for (let slot = 1; slot <= SAVE_SLOTS; slot++) if (readSlotInfo(store, profile, slot)) return true;
  return false;
}

/** Строка слота для списка сохранений: день, сложность и время записи; null — слот пуст или повреждён. */
export function readSlotInfo(store: SaveStore, profile: string, slot: number | null): SlotInfo | null {
  const raw = readSaveRaw(store, profile, slot);
  if (raw === null) return null;
  try {
    const s = JSON.parse(raw) as { version?: unknown; day?: unknown; difficulty?: Difficulty; savedAt?: unknown };
    if (typeof s.day !== "number" || !Number.isFinite(s.day)) return null;
    if (s.version === 2) return slot === null ? { day: s.day, difficulty: "casual", at: 0 } : null;
    if (s.version !== 3 && s.version !== 4) return null;
    return {
      day: s.day,
      difficulty: s.difficulty === "hardcore" ? "hardcore" : "casual",
      at: typeof s.savedAt === "number" && Number.isFinite(s.savedAt) ? s.savedAt : 0,
    };
  } catch {
    return null;
  }
}

/** Новая игра: стирает автосохранение всех версий (ручные слоты не трогает). */
export function clearAutosave(store: SaveStore, profile: string): void {
  for (const key of autosaveKeys(profile)) store.remove(key);
}
