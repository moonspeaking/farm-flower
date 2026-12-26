// Меню игры, пауза и слоты сохранений поверх игровой сцены.
import type { Container } from "pixi.js";
import { audio } from "./audio";
import type { Farm } from "./farm";
import type { Menu } from "./menu";
import type { GameContext } from "./game-context";
import type { Rules } from "./rules";
import { gameMenu, optionsScreen, pauseOverlay, saveLoadScreen } from "./screens";
import type { Difficulty, Game } from "./state";
import type { Town } from "./town";
import { QuestScreen } from "./questscreen";

export interface OverlayHost {
  readonly world: Container;
  readonly rules: Rules;
  readonly menu: Menu;
  readonly ctx: GameContext;
  currentGame(): Game | null;
  curFarm(): Farm | null;
  curTown(): Town | null;
  showMenu(): void;
  start(fresh: boolean, difficulty?: Difficulty, slot?: number | null): boolean;
}

/** Клавиши/меню паузы: пока открыт `paused` или меню игры (`closeMenu`), таймеры мира стоят. */
export function createOverlays(host: OverlayHost) {
  let paused: Container | null = null;
  let closeMenu: (() => void) | null = null;
  let slotsClose: (() => void) | null = null;

  const resume = () => {
    paused?.destroy({ children: true });
    paused = null;
  };

  /** Экран слотов сохранений поверх меню игры; игра стоит, пока открыто меню (closeMenu). */
  const openSlots = (f: Farm, mode: "save" | "load") => {
    slotsClose?.();
    slotsClose = saveLoadScreen(host.world, host.rules, mode, {
      confirm: mode === "load",
      exportFile: () => f.exportSave(),
      pick: (slot) => {
        if (mode === "save") return f.persist(slot);
        if (!host.start(false, undefined, slot)) return false;
        closeMenu?.();
        return true;
      },
      close: () => (slotsClose = null),
    }, host.ctx);
  };

  function openMenu(f: Farm) {
    if (closeMenu || paused) return;
    const cur = host.currentGame();
    if (!cur) return;
    const done = () => (closeMenu = null);
    closeMenu = gameMenu(host.world, host.rules, {
      options: () => optionsScreen(host.world, host.rules, done),
      save: () => openSlots(f, "save"),
      load: () => openSlots(f, "load"),
      quests: () => {
        // журнал заданий (quest 159; 290) — как окно паузы: Space/Esc его закрывают
        paused = new QuestScreen(cur, () => (paused = null));
        host.world.addChild(paused);
      },
      exit: () => {
        done();
        f.persist();
        audio.playMusic("menu");
        host.showMenu();
      },
      closed: done,
    });
  }

  const handleKey = (e: KeyboardEvent) => {
    // F — полный экран и обратно (работает и в меню); на iPhone Fullscreen API нет — тогда игра ставится на главный экран как PWA
    if (e.code === "KeyF" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
      else void document.documentElement.requestFullscreen?.().catch(() => undefined);
      return;
    }
    if (e.code !== "Space" && e.code !== "Escape") return;
    const farm = host.curFarm();
    if (!farm || !(farm.visible || host.curTown()?.visible)) return;
    e.preventDefault();
    if (e.code === "Escape") {
      if (slotsClose) slotsClose();
      else if (closeMenu) closeMenu();
      else if (!paused) openMenu(farm);
      return;
    }
    if (!farm.visible || closeMenu) return;
    if (paused) resume();
    else paused = pauseOverlay(host.world, host.rules);
  };

  return {
    openMenu,
    handleKey,
    /** Игровые таймеры стоят, пока открыто меню или пауза. */
    blocked: () => !!paused || !!closeMenu,
    persistIfHidden: () => {
      if (document.hidden) host.curFarm()?.persist();
    },
  };
}
