// Починка и миграция старых сохранений: легаси-поля квестов переезжают в Game, потерянные лимиты
// и журналы заданий восстанавливаются по самим правилам, а не по захардкоженным ID.
import type { Action, DialogNode, Quest, QuestState } from "./quests";
import type { Rules } from "./rules";
import type { FarmState } from "./state";

/** Поля игры, которые нужны миграциям (Game удовлетворяет этому интерфейсу). */
export interface MigrationTarget {
  questStates: Record<number, QuestState>;
  marks: string[];
  items: Record<string, number>;
  bugItems: Record<string, number>;
  helper: boolean;
  seeds: string[];
  farms: Record<number, FarmState>;
  boxes: number;
}

/**
 * Переносит поля старых сохранений в общие поля Game и чистит легаси-мусор (одно место для всех версий):
 * метки/предметы/Робин хранились в состоянии каждой локации, семена могли лежать списком «a; b»,
 * уровень совы — в owlLevel, первый ящик на 3-й ферме — 0, remove_items с «;» оставлял мусорный ключ.
 */
export function migrateLegacy(target: MigrationTarget, base: Rules): void {
  let oldHelper = false;
  for (const q of Object.values(target.questStates)) {
    for (const m of q.marks ?? []) if (!target.marks.includes(m)) target.marks.push(m);
    for (const [k, v] of Object.entries(q.items ?? {})) target.items[k] = Math.max(target.items[k] ?? 0, v);
    for (const [k, v] of Object.entries(q.bugItems ?? {})) target.bugItems[k] = Math.max(target.bugItems[k] ?? 0, v);
    if (q.helper) oldHelper = true;
    delete q.marks;
    delete q.items;
    delete q.bugItems;
    delete q.helper;
    delete q.unlocks;
  }
  if (oldHelper) target.helper = true;
  for (const k of Object.keys(target.items)) if (k.includes(";")) delete target.items[k];
  const normalizeSeeds = (list: string[] | undefined) => [...new Set((list ?? []).flatMap((s) => s.split(";").map((x) => x.trim())).filter(Boolean))]
    .filter((s) => base.vegetations[s]);
  target.seeds = normalizeSeeds(target.seeds);
  for (const f of Object.values(target.farms)) {
    if (!f) continue;
    if (Array.isArray(f.seeds)) f.seeds = normalizeSeeds(f.seeds);
    f.barrels = Math.max(1, f.barrels ?? 1);
    f.boxes = Math.max(1, f.boxes ?? 1);
    if (f.owlLevel && !f.statues?.owl) f.statues = { ...(f.statues ?? {}), owl: f.owlLevel };
    delete f.owlLevel;
  }
  if (target.boxes < 1) target.boxes = 1;
}

/** Блоки действий квеста подряд: прямые действия частей и действия ответов (в порядке обхода XML). */
function questActionBlocks(q: Quest): Action[][] {
  const blocks: Action[][] = [];
  const walk = (nodes: DialogNode[]) => {
    for (const node of nodes) {
      for (const ans of node.answers ?? []) {
        blocks.push(ans.actions);
        walk(ans.dialog);
      }
    }
  };
  for (const sq of Object.values(q.sub_quests)) {
    blocks.push(sq.actions);
    walk(sq.dialog);
  }
  return blocks;
}

/**
 * Чистит журнал от последствий старого хранения: записи другой локации раньше могли лежать в состоянии
 * текущей (add_quest с location="..."), поэтому после выполнения задания в своей локации строка не удалялась.
 * Убираем дубли и записи, чей квест уже done; при необходимости переносим запись в состояние её локации.
 */
export function normalizeJournals(target: MigrationTarget, base: Rules): void {
  const kept = new Map<string, { stateKey: number; canonical: boolean }>();
  for (const [stateKeyRaw, state] of Object.entries(target.questStates)) {
    const journal = state?.journal;
    if (!journal) continue;
    const stateKey = Number(stateKeyRaw);
    for (const [key, entry] of Object.entries(journal)) {
      const m = /^location_(\d+)\/(.+)$/.exec(key);
      const n = m ? Number(m[1]) : stateKey;
      const questName = entry?.quest || m?.[2] || "";
      const quests = n === 1 ? base.quests : base.locations?.[String(n)]?.quests;
      if (!quests?.[questName] || target.questStates[n]?.status?.[questName] === "done") {
        delete journal[key];
        continue;
      }
      const canonical = stateKey === n;
      const prev = kept.get(key);
      if (!prev) {
        kept.set(key, { stateKey, canonical });
      } else if (canonical && !prev.canonical) {
        const prevJournal = target.questStates[prev.stateKey]?.journal;
        if (prevJournal) delete prevJournal[key];
        kept.set(key, { stateKey, canonical });
      } else {
        delete journal[key];
      }
    }
  }
}

/**
 * Чинит старые сохранения по самим правилам квестов вместо захардкоженных ID:
 * 1) если квест уже принят (в enabled есть часть, которую включает блок с add_quest/add_task), восстанавливает
 *    запись журнала, недостающие задачи и их count, а также потерянный set_pests_key из этого блока;
 * 2) досчитывает лимиты падения bugItems по всем задачам журнала: сколько ещё нужно по заданию, столько и может
 *    выпасть (иначе при потерянном лимите предметы из вредителей перестают падать).
 */
export function restoreQuestProgress(target: MigrationTarget, base: Rules): void {
  for (const [locKey, state] of Object.entries(target.questStates)) {
    if (!state?.enabled) continue;
    const n = Number(locKey);
    if (!Number.isFinite(n)) continue;
    if (n !== 1 && !base.locations[String(n)]) continue;
    const locName = `location_${n}`;
    const quests = n === 1 ? base.quests : base.locations[String(n)].quests;
    for (const [questName, quest] of Object.entries(quests)) {
      const enabled = state.enabled[questName] ?? [];
      if (!enabled.length) continue;
      let setup: Action[] | null = null;
      for (const block of questActionBlocks(quest)) {
        const enables = block.some((a) =>
          (a.type === "enable_sub_quest" || a.type === "next_sub_quest" || a.type === "open_next_sub_quest") &&
          enabled.includes(a.name));
        if (!enables) continue;
        const journalActs = block.some((a) =>
          (a.type === "add_quest" || a.type === "add_task" || a.type === "add_task_count") &&
          a.quest_name === questName && (a.location || locName) === locName);
        if (journalActs) setup = block;
      }
      if (!setup) continue;
      for (const a of setup) {
        if (a.type === "set_pests_key" && !state.pestsKey && a.key) state.pestsKey = a.key;
      }
      const addQuest = setup.find((a) => a.type === "add_quest" && a.quest_name === questName && (a.location || locName) === locName);
      const tasks = setup.filter((a): a is Extract<Action, { type: "add_task" | "add_task_count" }> =>
        (a.type === "add_task" || a.type === "add_task_count") && a.quest_name === questName && (a.location || locName) === locName);
      if (addQuest?.type !== "add_quest") continue;
      state.journal ??= {};
      let entry = state.journal[`${locName}/${questName}`];
      if (!entry) {
        entry = { person: addQuest.person, location: locName, quest: questName, tasks: [] };
        state.journal[`${locName}/${questName}`] = entry;
      } else if (!Array.isArray(entry.tasks)) {
        entry.tasks = [];
      }
      for (const a of tasks) {
        const count = a.type === "add_task_count" ? Number(a.count) : undefined;
        const task = entry.tasks.find((t) => t.item === a.item);
        if (task) {
          if (count === undefined) delete task.count;
          else task.count = count;
        } else {
          entry.tasks.push(count === undefined ? { item: a.item } : { item: a.item, count });
        }
      }
    }
  }
  // предметы, которые падают из вредителей (bugs[*].items)
  const drops = new Set<string>();
  for (const bug of Object.values(base.bugs)) {
    for (const it of String(bug.items ?? "").split(";")) {
      const name = it.trim();
      if (name) drops.add(name);
    }
  }
  for (const state of Object.values(target.questStates)) {
    for (const entry of Object.values(state?.journal ?? {})) {
      for (const task of entry?.tasks ?? []) {
        if (!drops.has(task.item)) continue;
        const need = Math.max(0, (task.count ?? 1) - (target.items[task.item] ?? 0));
        target.bugItems[task.item] = Math.max(target.bugItems[task.item] ?? 0, need);
      }
    }
  }
}
