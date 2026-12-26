// Таблица рекордов: хранение и отбор записей без Pixi (экран — screens/records.ts).
import type { Rules } from "./rules";
import type { Difficulty } from "./state";
import { localStore, readJson, type SaveStore, writeJson } from "./storage";

export interface Score {
  name: string;
  days: number;
  money: number;
  /** Текущая игра — помечается значком «В Игре». */
  current?: boolean;
  /** Сложность игры: таблицы рекордов раздельные (highscores_difficult); без значения — легкая. */
  difficulty?: Difficulty;
}

const SCORES_KEY = "iris-flower-scores";

export const scoreDifficulty = (s: Score): Difficulty => s.difficulty ?? "casual";

export function loadScores(rules: Rules, store: SaveStore = localStore): Score[] {
  const saved = readJson<Score[] | null>(store, SCORES_KEY, null, (v): v is Score[] => Array.isArray(v));
  return saved ?? rules.default_scores.map((s) => ({ ...s }));
}

/** Записывает результат игры в таблицу (одна запись на игру); возвращает таблицу. */
export function recordScore(
  rules: Rules,
  name: string,
  days: number,
  money: number,
  finished: boolean,
  difficulty: Difficulty = "casual",
  store: SaveStore = localStore,
): Score[] {
  // «В Игре» — только у текущей игры своей сложности; остальные таблицы не трогаем
  const rest = loadScores(rules, store).filter((s) => !(s.current && scoreDifficulty(s) === difficulty));
  rest.push({ name, days, money, current: !finished, difficulty });
  const sort = (a: Score, b: Score) => b.money - a.money || b.days - a.days;
  const top = (["casual", "hardcore"] as Difficulty[]).flatMap((d) => rest.filter((s) => scoreDifficulty(s) === d).sort(sort).slice(0, 10));
  writeJson(store, SCORES_KEY, top);
  return top;
}
