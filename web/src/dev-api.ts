// Отладочный API для e2e-тестов и консоли (подключается в DEV через window.__game).
// Именованные операции вместо доступа тестов к приватным полям Farm/BouquetScreen/Town.
import type { Application, Container } from "pixi.js";
import type { Bug, Helper } from "./bugs";
import type { BouquetScreen } from "./bouquets";
import type { Farm } from "./farm";
import type { Menu } from "./menu";
import type { RidgeView } from "./ridge";
import type { Rules } from "./rules";
import type { Game } from "./state";
import type { Town } from "./town";
import type { WorldMap } from "./worldmap";
import type { WorldSession } from "./world-session";

export interface DevBugInfo {
  index: number;
  kind: string;
  x: number;
  y: number;
  life: number;
  maxLife: number;
  dead: boolean;
}

export interface DevProductPoint {
  x: number;
  y: number;
  index: number;
  name: string;
}

export interface DevGhostPoint {
  order: number;
  slot: number;
  x: number;
  y: number;
}

export interface DevHelperInfo {
  x: number;
  y: number;
  visible: boolean;
  gone: boolean;
  thirsty: boolean;
}

export interface GameDevApi {
  readonly app?: Application;
  readonly rules: Rules;
  readonly menu: Menu;
  readonly farm: Farm | null;
  readonly town: Town | null;
  readonly game: Game | null;
  readonly map: WorldMap | null;
  enter(n: number, scene: "farm" | "town"): void;
  dismissTutorial(): void;
  has(names: string[]): boolean;
  readonly dev: {
    farmMode(): "shop" | "day" | null;
    farmPaused(): boolean;
    overlaysBlocked(): boolean;
    comicOpen(): boolean;
    trophyAwardOpen(): boolean;
    isDayEndPromptOpen(): boolean;
    productPoint(ridgeIndex: number): DevProductPoint | null;
    queueBugGroup(bugs: string[]): void;
    bugs(): DevBugInfo[];
    parkBug(index: number, x: number, y: number): void;
    isBugDead(index: number): boolean;
    helper(): DevHelperInfo | null;
    bouquetsOpen(): boolean;
    /** Точки на свободных местах букета, которые hitTest Pixi действительно отдаёт нужному спрайту. */
    bouquetClickPoints(order: number): DevGhostPoint[];
    /** Точка цветка в корзине (для перетаскивания мышью). */
    bouquetLoosePoint(product: string): { x: number; y: number } | null;
    /** Центр спрайта свободного места букета (куда тащить цветок). */
    bouquetGhostPoint(order: number, slot: number): { x: number; y: number } | null;
    townPersonPoint(name: string): { x: number; y: number } | null;
    townOverlayOpen(): boolean;
  };
}

interface SpriteBox {
  getGlobalPosition(): { x: number; y: number };
  width: number;
  height: number;
}

interface CrittersInternal {
  arriver: { state: { groups: { bugs: string[]; delay: number; wait: number }[]; wait: number; next: number } };
  bugs: Bug[];
  helper: Helper | null;
}

interface FarmInternal {
  mode: "shop" | "day";
  paused: boolean;
  endPrompt: unknown;
  ridges: RidgeView[];
  critters: CrittersInternal;
  bouquets: BouquetScreen | null;
}

interface RidgeInternal {
  plant: { products: (string | null)[] } | null;
  productViews: (SpriteBox | null)[];
}

interface BouquetInternal {
  ghosts: { order: number; slot: number; sprite: SpriteBox }[];
  loose: { product: string; sprite: SpriteBox }[];
}

interface TownInternal {
  people: Record<string, SpriteBox[]>;
  overlay: { children: unknown[] };
}

function clickablePoint(
  sprite: SpriteBox,
  boundary: { hitTest(x: number, y: number): unknown },
): { x: number; y: number } | null {
  const p = sprite.getGlobalPosition();
  const x0 = p.x - sprite.width / 2;
  const y0 = p.y - sprite.height / 2;
  for (let gy = 0.1; gy <= 0.9; gy += 0.1) {
    for (let gx = 0.1; gx <= 0.9; gx += 0.1) {
      const x = Math.round(x0 + sprite.width * gx);
      const y = Math.round(y0 + sprite.height * gy);
      if (boundary.hitTest(x, y) === sprite) return { x, y };
    }
  }
  return null;
}

function hasLabel(root: Container, label: string): boolean {
  return root.children.some((c) => c.label === label || hasLabel(c, label));
}

export function createGameDevApi(opts: {
  app?: Application;
  world: Container;
  session: WorldSession;
  menu: Menu;
  rules: Rules;
  hasImages(names: string[]): boolean;
  blocked?: () => boolean;
}): GameDevApi {
  const { app, world, session, menu, rules, hasImages, blocked } = opts;
  const farmInternal = (): FarmInternal | null => {
    const farm = session.curFarm();
    return farm ? (farm as unknown as FarmInternal) : null;
  };
  const townInternal = (): TownInternal | null => {
    const town = session.curTown();
    return town ? (town as unknown as TownInternal) : null;
  };

  const api: GameDevApi = {
    get app() {
      return app;
    },
    rules,
    menu,
    get farm() {
      return session.curFarm();
    },
    get town() {
      return session.curTown();
    },
    get game() {
      return session.currentGame();
    },
    get map() {
      return session.map;
    },
    enter: (n, scene) => {
      const g = session.currentGame();
      if (g) void session.enter(g, n, scene);
    },
    dismissTutorial: () => session.dismissTutorial(),
    has: (names) => hasImages(names),
    dev: {
      farmMode: () => farmInternal()?.mode ?? null,
      farmPaused: () => farmInternal()?.paused === true,
      overlaysBlocked: () => blocked?.() ?? false,
      comicOpen: () => hasLabel(world, "comic"),
      trophyAwardOpen: () => hasLabel(world, "trophy-award"),
      isDayEndPromptOpen: () => Boolean(farmInternal()?.endPrompt),
      productPoint: (ridgeIndex) => {
        const ridge = farmInternal()?.ridges[ridgeIndex] as RidgeInternal | undefined;
        const products = ridge?.plant?.products;
        if (!ridge || !products) return null;
        const index = products.findIndex((p) => p !== null);
        const sprite = index >= 0 ? ridge.productViews[index] : null;
        if (index < 0 || !sprite) return null;
        const p = sprite.getGlobalPosition();
        return { x: p.x + sprite.width / 2, y: p.y + sprite.height / 2, index, name: products[index] as string };
      },
      queueBugGroup: (bugs) => {
        const f = farmInternal();
        if (!f) return;
        const state = f.critters.arriver.state;
        state.groups = [{ bugs: [...bugs], delay: 0, wait: 0 }];
        state.wait = 0;
      },
      bugs: () => (farmInternal()?.critters.bugs ?? []).map((b, index) => ({
        index, kind: b.kind, x: b.x, y: b.y, life: b.life, maxLife: b.maxLife, dead: b.dead,
      })),
      parkBug: (index, x, y) => {
        const bug = farmInternal()?.critters.bugs[index];
        if (!bug) return;
        bug.speed = 0;
        bug.x = x;
        bug.y = y;
      },
      isBugDead: (index) => farmInternal()?.critters.bugs[index]?.dead === true,
      helper: () => {
        const h = farmInternal()?.critters.helper;
        return h ? { x: h.x, y: h.y, visible: h.visible, gone: h.gone, thirsty: h.thirsty } : null;
      },
      bouquetsOpen: () => !!farmInternal()?.bouquets,
      bouquetClickPoints: (order) => {
        const screen = farmInternal()?.bouquets as BouquetInternal | null | undefined;
        if (!screen || !app) return [];
        const boundary = app.renderer.events.rootBoundary;
        const out: DevGhostPoint[] = [];
        for (const ghost of screen.ghosts) {
          if (ghost.order !== order) continue;
          const point = clickablePoint(ghost.sprite, boundary);
          if (point) out.push({ order: ghost.order, slot: ghost.slot, ...point });
        }
        return out;
      },
      bouquetLoosePoint: (product) => {
        const screen = farmInternal()?.bouquets as BouquetInternal | null | undefined;
        const item = screen?.loose.find((l) => l.product === product);
        if (!item || !app) return null;
        return clickablePoint(item.sprite, app.renderer.events.rootBoundary);
      },
      bouquetGhostPoint: (order, slot) => {
        const screen = farmInternal()?.bouquets as BouquetInternal | null | undefined;
        const ghost = screen?.ghosts.find((g) => g.order === order && g.slot === slot);
        if (!ghost) return null;
        const p = ghost.sprite.getGlobalPosition();
        return { x: p.x, y: p.y };
      },
      townPersonPoint: (name) => {
        const sprite = townInternal()?.people[name]?.[0];
        if (!sprite) return null;
        const p = sprite.getGlobalPosition();
        return { x: p.x + sprite.width / 2, y: p.y + sprite.height / 2 };
      },
      townOverlayOpen: () => (townInternal()?.overlay.children.length ?? 0) > 0,
    },
  };
  return api;
}
