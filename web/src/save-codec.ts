// Кодек сохранений: сериализация в нормализованный v4, разбор v4/v3/v2, проверка формы и миграции.
// Game только применяет готовый DecodedSave к своим полям; браузерное хранилище здесь не используется.
import type { ArriverState } from "./bug-arriver";
import type { QuestState } from "./quests";
import type { Rules } from "./rules";
import { migrateLegacy, normalizeJournals, restoreQuestProgress, type MigrationTarget } from "./save-migrations";
import { SAVE_VERSION } from "./saves";
import type { Difficulty, FarmState, PlantSave, SkillName, WorldState } from "./state";
import type { TrophyState } from "./trophies";

/** Нормализованное сохранение (без легаси-полей). */
interface SaveV4 {
  version: 4;
  day: number;
  gold: number;
  exp: number;
  skills: Record<SkillName, number>;
  kills: Record<string, number>;
  gathered: Record<string, number>;
  attackSpecific: Record<string, number>;
  productSpecific: Record<string, number>;
  tutorial: string[];
  loc: number;
  farms: Record<number, FarmState>;
  nextWaves?: Record<number, number>;
  weapons: string[];
  helper: boolean;
  medals: Record<string, number>;
  trophies: Record<string, TrophyState>;
  questStates: Record<number, QuestState>;
  world: WorldState;
  marks: string[];
  difficulty: Difficulty;
  items: Record<string, number>;
  bugItems: Record<string, number>;
  rngState?: number;
  savedAt?: number;
}

/** Старый формат v3: часть полей необязательна, легаси-поля чинятся при загрузке. */
interface SaveV3 {
  version: 3;
  day: number;
  gold: number;
  exp: number;
  skills: Record<SkillName, number>;
  kills: Record<string, number>;
  gathered: Record<string, number>;
  attackSpecific: Record<string, number>;
  productSpecific: Record<string, number>;
  tutorial: string[];
  loc: number;
  farms: Record<number, FarmState>;
  nextWaves?: Record<number, number>;
  weapons?: string[];
  helper?: boolean;
  owl?: boolean;
  medals?: Record<string, number>;
  trophies?: Record<string, TrophyState>;
  questStates: Record<number, QuestState>;
  world: WorldState;
  marks?: string[];
  difficulty?: Difficulty;
  items?: Record<string, number>;
  bugItems?: Record<string, number>;
  rngState?: number;
  savedAt?: number;
}

/** Самый старый формат v2 (одна ферма). */
interface SaveV2 {
  version: 2;
  day: number;
  gold: number;
  water: number;
  exp: number;
  skills: Record<SkillName, number>;
  kills: Record<string, number>;
  gathered: Record<string, number>;
  attackSpecific: Record<string, number>;
  productSpecific: Record<string, number>;
  barrels: number;
  boxes: number;
  well: boolean;
  storage: Record<string, number>;
  boughtRidges: number[];
  plants: (PlantSave | null)[];
  seeds: string[];
  quests: QuestState;
  bouquets: { next: number; orders: { items: string[]; placed: (string | null)[] }[]; done: number };
  tutorial: string[];
}

/** Что нужно кодеку от Game для записи (Game удовлетворяет этому интерфейсу). */
export interface SaveSource {
  readonly day: number;
  readonly gold: number;
  readonly exp: number;
  readonly skills: Record<SkillName, number>;
  readonly kills: Record<string, number>;
  readonly gathered: Record<string, number>;
  readonly attackSpecific: Record<string, number>;
  readonly productSpecific: Record<string, number>;
  readonly tutorial: string[];
  readonly loc: number;
  readonly farms: Record<number, FarmState>;
  readonly arrivers: Record<number, ArriverState>;
  readonly questStates: Record<number, QuestState>;
  readonly world: WorldState;
  readonly marks: string[];
  readonly items: Record<string, number>;
  readonly bugItems: Record<string, number>;
  readonly weapons: string[];
  readonly helper: boolean;
  readonly medals: Record<string, number>;
  readonly trophies: Record<string, TrophyState>;
  readonly difficulty: Difficulty;
  rngState(): number;
  farmSnapshot(plants: (PlantSave | null)[]): FarmState;
}

/** Готовое к применению сохранение после проверки и миграций. */
export interface DecodedSave {
  day: number;
  gold: number;
  exp: number;
  skills: Record<SkillName, number>;
  kills: Record<string, number>;
  gathered: Record<string, number>;
  attackSpecific: Record<string, number>;
  productSpecific: Record<string, number>;
  tutorial: string[];
  loc: number;
  farms: Record<number, FarmState>;
  /** Ферма текущей локации (уже после миграций). */
  farm: FarmState;
  nextWaves: Record<number, number>;
  questStates: Record<number, QuestState>;
  world: WorldState;
  marks: string[];
  items: Record<string, number>;
  bugItems: Record<string, number>;
  weapons: string[];
  helper: boolean;
  medals: Record<string, number>;
  trophies: Record<string, TrophyState>;
  difficulty: Difficulty;
  rngState?: number;
  savedAt?: number;
  /** Старый флаг совы v3 (add_owl до уровней статуй). */
  legacyOwl: boolean;
}

/** Записать игру в нормализованный JSON v4. */
export function encodeSave(game: SaveSource, plants: (PlantSave | null)[], savedAt: number): string {
  const data: SaveV4 = {
    version: 4,
    day: game.day,
    gold: game.gold,
    exp: game.exp,
    skills: game.skills,
    kills: game.kills,
    gathered: game.gathered,
    attackSpecific: game.attackSpecific,
    productSpecific: game.productSpecific,
    tutorial: game.tutorial,
    loc: game.loc,
    farms: { ...game.farms, [game.loc]: game.farmSnapshot(plants) },
    nextWaves: Object.fromEntries(Object.entries(game.arrivers).map(([location, wave]) => [location, wave.next])),
    questStates: game.questStates,
    world: game.world,
    marks: game.marks,
    items: game.items,
    bugItems: game.bugItems,
    weapons: game.weapons,
    helper: game.helper,
    medals: game.medals,
    trophies: game.trophies,
    difficulty: game.difficulty,
    rngState: game.rngState(),
    savedAt,
  };
  return JSON.stringify(data);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function decodeV2(s: SaveV2, base: Rules): DecodedSave | null {
  if (s.version !== 2) return null;
  const farm: FarmState = {
    water: s.water,
    barrels: s.barrels,
    boxes: s.boxes,
    well: !!s.well,
    storage: s.storage,
    boughtRidges: s.boughtRidges,
    plants: s.plants,
    seeds: s.seeds,
    bouquets: s.bouquets,
  };
  const farms: Record<number, FarmState> = { 1: farm };
  const questStates: Record<number, QuestState> = { 1: s.quests };
  const target: MigrationTarget = {
    questStates, marks: [], items: {}, bugItems: {}, helper: false, seeds: [...base.seeds], farms, boxes: 1,
  };
  migrateLegacy(target, base);
  restoreQuestProgress(target, base);
  normalizeJournals(target, base);
  return {
    day: s.day,
    gold: s.gold,
    exp: s.exp,
    skills: s.skills,
    kills: s.kills,
    gathered: s.gathered,
    attackSpecific: s.attackSpecific,
    productSpecific: s.productSpecific,
    tutorial: s.tutorial,
    loc: 1,
    farms,
    farm,
    nextWaves: {},
    questStates,
    world: { towns: { location_1: true }, farms: { location_1: true } },
    marks: target.marks,
    items: target.items,
    bugItems: target.bugItems,
    weapons: [],
    helper: target.helper,
    medals: {},
    trophies: {},
    difficulty: "casual",
    rngState: undefined,
    savedAt: undefined,
    legacyOwl: false,
  };
}

function decodeV3OrV4(s: SaveV3 | SaveV4, base: Rules, isFile: boolean): DecodedSave | null {
  if (s.version !== 3 && s.version !== SAVE_VERSION) return null;
  if (!Number.isFinite(s.day) || !Number.isFinite(s.gold)) return null;
  if (s.loc !== 1 && !Object.hasOwn(base.locations, s.loc)) return null;
  const farm = s.farms?.[s.loc];
  if (!Array.isArray(farm?.plants) || !Array.isArray(farm.boughtRidges)) return null;
  if (isFile && (!Array.isArray(s.tutorial) || !s.skills || !s.world?.towns || !s.world.farms ||
    !s.questStates || !Number.isFinite(s.exp) || !Array.isArray(farm.seeds) ||
    !farm.storage || !Array.isArray(farm.bouquets?.orders))) return null;

  const legacy = s.version === 3 ? (s as SaveV3) : null;
  const target: MigrationTarget = {
    questStates: s.questStates,
    marks: s.marks ?? [],
    items: s.items ?? {},
    bugItems: s.bugItems ?? {},
    helper: !!s.helper,
    seeds: [...base.seeds],
    farms: s.farms,
    boxes: 1,
  };
  migrateLegacy(target, base);
  restoreQuestProgress(target, base);
  normalizeJournals(target, base);

  // сохранения до уровней совы: add_owl ставил только флаг owl — сова первой фермы первого уровня
  if (legacy?.owl && s.loc === 1) {
    farm.statues = { ...(farm.statues ?? {}) };
    if (!farm.statues.owl) farm.statues.owl = 1;
  }

  return {
    day: s.day,
    gold: s.gold,
    exp: s.exp,
    skills: s.skills,
    kills: s.kills,
    gathered: s.gathered,
    attackSpecific: s.attackSpecific,
    productSpecific: s.productSpecific,
    tutorial: s.tutorial,
    loc: s.loc,
    farms: s.farms,
    farm,
    nextWaves: s.nextWaves ?? {},
    questStates: target.questStates,
    world: s.world,
    marks: target.marks,
    items: target.items,
    bugItems: target.bugItems,
    weapons: s.weapons ?? [],
    helper: target.helper,
    medals: s.medals ?? {},
    trophies: s.trophies ?? {},
    difficulty: s.difficulty ?? "casual",
    rngState: s.rngState,
    savedAt: s.savedAt,
    legacyOwl: !!legacy?.owl,
  };
}

/**
 * Разобрать JSON сохранения v4/v3/v2, проверить форму и прогнать миграции.
 * Файл v2 (импорт) не принимается — как и раньше; ручные слоты v2 не читаются хранилищем.
 */
export function decodeSave(raw: string, base: Rules, isFile: boolean): DecodedSave | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isObject(parsed)) return null;
    const version = parsed.version;
    if (version === 2) return isFile ? null : decodeV2(parsed as unknown as SaveV2, base);
    if (version === 3) return decodeV3OrV4(parsed as unknown as SaveV3, base, isFile);
    if (version === SAVE_VERSION) return decodeV3OrV4(parsed as unknown as SaveV4, base, isFile);
    return null;
  } catch {
    return null;
  }
}
