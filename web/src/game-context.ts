// Прикладной контекст игрока: связка хранилища и текущего профиля для запуска/загрузки Game и работы со слотами.
// Доменный state.ts не знает про localStorage и currentProfile — всё это здесь.
import { currentProfile } from "./profiles";
import type { Rules } from "./rules";
import {
  clearAutosave,
  hasAutosave as storeHasAutosave,
  hasManualSave as storeHasManualSave,
  readSlotInfo,
  type SlotInfo,
} from "./saves";
import { Game, type GameOptions } from "./state";
import { localStore, type SaveStore } from "./storage";

export interface GameContext {
  readonly store: SaveStore;
  /** id текущего игрока; перечитывается при смене профиля. */
  profile(): string;
}

/** Контекст браузерного приложения: localStorage и выбранный сейчас игрок. */
export function appGameContext(store: SaveStore = localStore): GameContext {
  return { store, profile: () => currentProfile(store)?.id ?? "0" };
}

/** Контекст с фиксированным профилем (тесты, импорт/экспорт). */
export function fixedGameContext(store: SaveStore, profile: string): GameContext {
  return { store, profile: () => profile };
}

export type NewGameOptions = Omit<GameOptions, "store" | "profile">;

export function newGame(rules: Rules, ctx: GameContext, opts: NewGameOptions = {}): Game {
  return new Game(rules, { ...opts, store: ctx.store, profile: ctx.profile() });
}

/** Загрузить игру из автосейва или ручного слота; null при отсутствии/ошибке (текущее состояние не трогается). */
export function fromSave(rules: Rules, ctx: GameContext, slot: number | null = null, opts: NewGameOptions = {}): Game | null {
  const game = newGame(rules, ctx, opts);
  return game.load(slot) ? game : null;
}

export function hasSave(ctx: GameContext): boolean {
  return storeHasAutosave(ctx.store, ctx.profile());
}

export function hasManualSave(ctx: GameContext): boolean {
  return storeHasManualSave(ctx.store, ctx.profile());
}

export function slotInfo(ctx: GameContext, slot: number | null): SlotInfo | null {
  return readSlotInfo(ctx.store, ctx.profile(), slot);
}

export function clearSave(ctx: GameContext): void {
  clearAutosave(ctx.store, ctx.profile());
}
