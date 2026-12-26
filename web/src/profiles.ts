// Игроки (учётные записи), как в оригинале (profiles/users.id, last_logged_user.dat, profiles/N/adventure.game):
// у каждого своё сохранение и свои флаги подсказок (они лежат в сохранении), рекорды и опции общие.

import { LEGACY_SAVE_KEYS, SAVE_KEY } from "./saves";
import { localStore, saveKey, SAVE_SLOTS, slotKey, type SaveStore } from "./storage";

export { SAVE_SLOTS, saveKey, slotKey } from "./storage";

export interface Profile {
  id: string;
  name: string;
}

interface Store {
  users: Profile[];
  current: string | null;
}

const KEY = "iris-flower-profiles";
/** Сохранения до появления игроков — при создании первого игрока переходят к нему. */
const LEGACY = LEGACY_SAVE_KEYS;
export const NAME_MAX = 20;

function read(store: SaveStore = localStore): Store {
  try {
    const s = JSON.parse(store.get(KEY) ?? "null") as Store | null;
    if (s && Array.isArray(s.users)) return s;
  } catch {
    // нет хранилища или испорченная запись — игроков нет
  }
  return { users: [], current: null };
}

function write(s: Store, store: SaveStore = localStore) {
  try {
    store.set(KEY, JSON.stringify(s));
  } catch {
    // без хранилища (приватный режим) игроки живут до перезагрузки
  }
}

export function profiles(store: SaveStore = localStore): Profile[] {
  return read(store).users;
}

export function currentProfile(store: SaveStore = localStore): Profile | null {
  const s = read(store);
  return s.users.find((u) => u.id === s.current) ?? null;
}

export function selectProfile(id: string, store: SaveStore = localStore) {
  const s = read(store);
  if (s.users.some((u) => u.id === id)) write({ ...s, current: id }, store);
}

/** Новый игрок становится текущим. Имя обрезается по краям; пустое или занятое — null. */
export function createProfile(raw: string, store: SaveStore = localStore): Profile | null {
  const name = raw.trim().slice(0, NAME_MAX);
  const s = read(store);
  if (!name || s.users.some((u) => u.name.toLowerCase() === name.toLowerCase())) return null;
  const id = String(s.users.reduce((m, u) => Math.max(m, Number(u.id) + 1), 0));
  const p = { id, name };
  // самый первый игрок забирает сохранение, сделанное до появления игроков
  if (!s.users.length) {
    try {
      for (const base of LEGACY) {
        const v = store.get(base);
        if (v === null) continue;
        store.set(saveKey(base, id), v);
        store.remove(base);
      }
    } catch {
      // нечего переносить
    }
  }
  write({ users: [...s.users, p], current: id }, store);
  return p;
}

/** Удаляет игрока вместе с его сохранениями (автосейв и ручные слоты); текущим становится первый оставшийся. */
export function deleteProfile(id: string, store: SaveStore = localStore) {
  const s = read(store);
  try {
    for (const base of [SAVE_KEY, ...LEGACY]) {
      store.remove(saveKey(base, id));
      for (let slot = 1; slot <= SAVE_SLOTS; slot++) store.remove(slotKey(base, id, slot));
    }
  } catch {
    // нечего удалять
  }
  const users = s.users.filter((u) => u.id !== id);
  write({ users, current: s.current === id ? (users[0]?.id ?? null) : s.current }, store);
}
