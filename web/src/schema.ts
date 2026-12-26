// Проверка data/rules.json: структура квестов, типы действий/условий и их атрибуты, ссылки на квесты,
// части, предметы, растения, метки и ключи волн. Вызывается при загрузке правил; ошибки печатаются списком.
import type { Action, Cond, Quest } from "./quests";
import type { BugDef } from "./rules";
import { validateGameData } from "./schema-data";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Обязательные строковые атрибуты каждого типа (таблица сверяется с типами Cond/Action при компиляции). */
const COND_REQUIRED: Record<Cond["type"], readonly string[]> = {
  have_mark: ["mark"],
  have_items: ["name", "count"],
  quest_status: ["name", "status"],
  have_empty_ridge: [],
  day_delay: ["id", "delay"],
};

const ACTION_REQUIRED: Record<Action["type"], readonly string[]> = {
  enable_sub_quest: ["name"], disable_sub_quest: ["name"], next_sub_quest: ["name"], open_next_sub_quest: ["name"],
  set_mark: ["mark"], reset_mark: ["mark"], set_mark_if_mark: ["condition_mark", "mark"],
  store_state: [], restore_state: [],
  enable_buy_well: ["enable"], enable_buy_water: ["enable"], enable_manual_work: ["enable"],
  set_pests_key: ["key"],
  enable_bug_item: ["item", "count"], reset_bug_item: ["item"],
  add_quest: ["person", "quest_name"],
  add_task: ["item", "quest_name"], add_task_count: ["count", "item", "quest_name"],
  remove_quest: ["quest_name"], remove_all_task: ["quest_name"],
  update_quest_title: ["quest_name", "title_from"], change_quest_person: ["quest_name", "person"],
  set_quest_status: ["status"],
  set_barrels: ["count"], set_boxes: ["count"], set_max_barrels: ["count"], set_max_boxes: ["count"], set_money: ["count"],
  remove_well: [], add_well: [], set_ridges: ["installed", "not_installed"],
  add_items: ["name", "count"], remove_items: ["name", "count"],
  enable_buy_vegetation: ["name"], disable_buy_vegetation: ["name"], add_vegetation: ["name"], remove_vegetation: ["name"],
  remove_all_vegetations: [], clear_bouquets: [],
  enable_bug_wave: ["name"], disable_bug_wave: ["name"],
  add_weapon: ["name"],
  add_owl: [], add_neptun: [], add_altar: [], add_horn: [], add_clock: [],
  add_dragon_medal1: [], add_dragon_medal2: [], add_dragon_medal3: [],
  enable_helper: [], disable_helper: [],
  enable_town: ["name"], disable_town: ["name"], enable_farm: ["name"], disable_farm: ["name"],
};

/** Необязательные атрибуты, которые exe читает у отдельных действий. */
const ACTION_EXTRA: Partial<Record<Action["type"], readonly string[]>> = {
  add_quest: ["location"], add_task: ["location"], add_task_count: ["location"], remove_quest: ["location"],
  remove_all_task: ["location"], update_quest_title: ["location"], change_quest_person: ["location"],
  remove_well: ["count"],
};

/** Метки, которые ставит код игры, а не действия квестов. */
const CODE_MARKS = new Set(["mega_fruit", "casual", "hardcore"]);
/** Отладочные метки оригинала: в данных нигде не ставятся (чит-квест open_all_locations и start_exams). */
const UNSET_MARKS = new Set(["debug", "exams_disabled"]);
/** Задача-подсказка в журнале без have_items: плод дерева-идола открывает финал меткой mega_fruit. */
const TASK_HINTS = new Set(["location_5/stihii:location_5/final:p_idol_tree"]);

interface Located {
  loc: string;
  quests: Record<string, Quest>;
  waveKeys: Set<string>;
}
interface ActRec extends Located {
  questName: string;
  quest: Quest;
  action: Action;
  path: string;
}
interface CondRec extends Located {
  questName: string;
  quest: Quest;
  cond: Cond;
  path: string;
}

const names = (v: unknown) => (typeof v === "string" ? v.split(";").map((s) => s.trim()).filter(Boolean) : []);
const finite = (v: string) => Number.isFinite(Number(v));

/** Проверяет rules.json; возвращает список ошибок (пусто — всё корректно). */
export function validateRules(data: unknown): string[] {
  const errors: string[] = [];
  if (!isObj(data)) return ["rules.json: ожидается объект"];
  const raw = data;

  for (const key of ["quests", "locations", "vegetations", "products", "bugs"]) {
    if (!isObj(raw[key])) errors.push(`${key}: ожидается объект`);
  }
  if (!Array.isArray(raw.weapons)) errors.push("weapons: ожидается массив имён оружия");
  if (errors.length) return errors;
  errors.push(...validateGameData(raw));

  const vegetations = new Set(Object.keys(raw.vegetations as Obj));
  const products = new Set(Object.keys(raw.products as Obj));
  const dropItems = new Set<string>();
  for (const bug of Object.values(raw.bugs as Record<string, BugDef>)) {
    for (const it of names(bug?.items)) dropItems.add(it);
  }
  const weapons = new Set((raw.weapons as unknown[]).filter((w): w is string => typeof w === "string"));
  const questItems = new Set([...dropItems, ...weapons]);
  const knownItems = new Set([...products, ...questItems, "money", "crystal"]);
  const haveNames = new Set([...knownItems, ...vegetations]);
  const taskItems = new Set([...haveNames, "talk"]);

  const locs = new Map<string, Located>();
  const baseQuests = raw.quests as Record<string, Quest>;
  locs.set("location_1", {
    loc: "location_1", quests: baseQuests,
    waveKeys: new Set(Array.isArray(raw.wave_keys) ? (raw.wave_keys as string[]) : []),
  });
  for (const [n, loc] of Object.entries(raw.locations as Obj)) {
    if (!isObj(loc) || !isObj(loc.quests)) {
      errors.push(`locations.${n}: ожидается объект с quests`);
      continue;
    }
    locs.set(`location_${n}`, {
      loc: `location_${n}`, quests: loc.quests as Record<string, Quest>,
      waveKeys: new Set(Array.isArray(loc.wave_keys) ? (loc.wave_keys as string[]) : []),
    });
  }
  const locationIds = new Set(locs.keys());
  const marks = new Set<string>(isObj(raw.marks_by_day) ? Object.keys(raw.marks_by_day) : []);
  for (const m of CODE_MARKS) marks.add(m);

  const actions: ActRec[] = [];
  const conds: CondRec[] = [];

  const checkCond = (c: unknown, base: Located & { questName: string; quest: Quest }, path: string) => {
    if (!isObj(c) || typeof c.type !== "string") {
      errors.push(`${path}: условие без type`);
      return;
    }
    const req = COND_REQUIRED[c.type as Cond["type"]];
    if (!req) {
      errors.push(`${path}: неизвестное условие ${c.type}`);
      return;
    }
    for (const k of req) {
      if (typeof c[k] !== "string") errors.push(`${path} (${c.type}): нет строкового атрибута ${k}`);
    }
    for (const k of Object.keys(c)) {
      if (k !== "type" && !req.includes(k)) errors.push(`${path} (${c.type}): лишний атрибут ${k}`);
    }
    if (typeof c.count === "string" && !finite(c.count)) errors.push(`${path} (${c.type}): count не число: ${c.count}`);
    if (typeof c.delay === "string" && !finite(c.delay)) errors.push(`${path} (${c.type}): delay не число: ${c.delay}`);
    if (req.every((k) => typeof c[k] === "string")) conds.push({ ...base, cond: c as unknown as Cond, path });
  };

  const checkAction = (a: unknown, base: Located & { questName: string; quest: Quest }, path: string) => {
    if (!isObj(a) || typeof a.type !== "string") {
      errors.push(`${path}: действие без type`);
      return;
    }
    const req = ACTION_REQUIRED[a.type as Action["type"]];
    if (!req) {
      errors.push(`${path}: неизвестное действие ${a.type}`);
      return;
    }
    for (const k of req) {
      if (typeof a[k] !== "string") errors.push(`${path} (${a.type}): нет строкового атрибута ${k}`);
    }
    const allowed = [...req, ...(ACTION_EXTRA[a.type as Action["type"]] ?? [])];
    for (const k of Object.keys(a)) {
      if (k !== "type" && !allowed.includes(k)) errors.push(`${path} (${a.type}): лишний атрибут ${k}`);
    }
    if (typeof a.count === "string" && !finite(a.count)) errors.push(`${path} (${a.type}): count не число: ${a.count}`);
    if (req.every((k) => typeof a[k] === "string")) {
      const action = a as unknown as Action;
      actions.push({ ...base, action, path });
      if ((action.type === "set_mark" || action.type === "set_mark_if_mark") && action.mark) marks.add(action.mark);
    }
  };

  const checkDialog = (nodes: unknown, base: Located & { questName: string; quest: Quest }, path: string) => {
    if (!Array.isArray(nodes)) {
      errors.push(`${path}: dialog должен быть массивом`);
      return;
    }
    nodes.forEach((node, i) => {
      const at = `${path}.dialog[${i}]`;
      if (!isObj(node)) return void errors.push(`${at}: узел диалога не объект`);
      if (!Array.isArray(node.answers)) return;
      node.answers.forEach((ans, j) => {
        const ap = `${at}.answers[${j}]`;
        if (!isObj(ans)) return void errors.push(`${ap}: ответ не объект`);
        if (Array.isArray(ans.active_if)) ans.active_if.forEach((c, k) => checkCond(c, base, `${ap}.active_if[${k}]`));
        else errors.push(`${ap}: active_if не массив`);
        if (Array.isArray(ans.actions)) ans.actions.forEach((a, k) => checkAction(a, base, `${ap}.actions[${k}]`));
        else errors.push(`${ap}: actions не массив`);
        if (ans.dialog !== undefined) checkDialog(ans.dialog, base, ap);
      });
    });
  };

  for (const located of locs.values()) {
    for (const [questName, quest] of Object.entries(located.quests)) {
      const qp = `${located.loc}/${questName}`;
      const base = { ...located, questName, quest };
      if (!isObj(quest)) {
        errors.push(`${qp}: квест не объект`);
        continue;
      }
      if (!isObj(quest.sub_quests)) {
        errors.push(`${qp}: sub_quests не объект`);
        continue;
      }
      if (Array.isArray(quest.enable_condition)) {
        quest.enable_condition.forEach((c, i) => checkCond(c, base, `${qp}.enable_condition[${i}]`));
      } else errors.push(`${qp}: enable_condition не массив`);
      if (Array.isArray(quest.enabled_sub_quests)) {
        for (const sub of quest.enabled_sub_quests) {
          if (!(sub in quest.sub_quests)) errors.push(`${qp}: enabled_sub_quests ссылается на несуществующую часть ${sub}`);
        }
      } else errors.push(`${qp}: enabled_sub_quests не массив`);
      for (const [subName, sub] of Object.entries(quest.sub_quests)) {
        const sp = `${qp}/${subName}`;
        if (!isObj(sub)) {
          errors.push(`${sp}: часть не объект`);
          continue;
        }
        if (Array.isArray(sub.actions)) sub.actions.forEach((a, i) => checkAction(a, base, `${sp}.actions[${i}]`));
        else errors.push(`${sp}: actions не массив`);
        checkDialog(sub.dialog, base, sp);
      }
    }
  }

  const byLoc = new Map([...locs].map(([k, v]) => [k, v.quests]));
  const markAllowed = (m: string) => marks.has(m) || UNSET_MARKS.has(m);
  const haveByQuest = new Map<string, Map<string, Set<number>>>();

  for (const rec of conds) {
    const { cond: c, loc, questName, path } = rec;
    const norm = (n: string) => (n === "crystal" ? "money" : n);
    switch (c.type) {
      case "have_mark":
        if (!markAllowed(c.mark)) errors.push(`${path}: метка ${c.mark} нигде не ставится`);
        break;
      case "have_items":
        if (!haveNames.has(c.name)) errors.push(`${path}: неизвестный предмет ${c.name}`);
        else {
          const key = `${loc}/${questName}`;
          const map = haveByQuest.get(key) ?? new Map<string, Set<number>>();
          haveByQuest.set(key, map);
          const item = norm(c.name);
          let counts = map.get(item);
          if (!counts) map.set(item, (counts = new Set()));
          counts.add(Number(c.count));
        }
        break;
      case "quest_status":
        if (!(c.name in rec.quests)) errors.push(`${path}: quest_status ссылается на несуществующий квест ${loc}/${c.name}`);
        break;
      case "day_delay":
      case "have_empty_ridge":
        break;
    }
  }

  for (const rec of actions) {
    const { action: a, loc, quest, questName, path } = rec;
    const checkQuestRef = (destLoc: string, target: string, what = "quest_name") => {
      const targetQuests = byLoc.get(destLoc);
      if (!targetQuests) errors.push(`${path} (${a.type}): неизвестная локация ${destLoc}`);
      else if (!(target in targetQuests)) errors.push(`${path} (${a.type}): ${what} ${target} не найден в ${destLoc}`);
      return Boolean(targetQuests && target in targetQuests);
    };
    switch (a.type) {
      case "enable_sub_quest": case "disable_sub_quest": case "next_sub_quest": case "open_next_sub_quest":
        if (!(a.name in quest.sub_quests)) errors.push(`${path} (${a.type}): часть ${a.name} не найдена в квесте ${loc}/${questName}`);
        break;
      case "set_mark_if_mark":
        if (!markAllowed(a.condition_mark)) errors.push(`${path}: условие метки ${a.condition_mark} нигде не ставится`);
        break;
      case "add_quest": case "remove_quest": case "remove_all_task": case "update_quest_title": case "change_quest_person":
        checkQuestRef(a.location || loc, a.quest_name);
        break;
      case "add_task": case "add_task_count": {
        const dest = a.location || loc;
        if (!taskItems.has(a.item)) errors.push(`${path} (${a.type}): неизвестный предмет задания ${a.item}`);
        if (!checkQuestRef(dest, a.quest_name)) break;
        if (a.item === "talk") break;
        const quirk = `${loc}/${questName}:${dest}/${a.quest_name}:${a.item}`;
        if (TASK_HINTS.has(quirk)) break;
        const item = a.item === "crystal" ? "money" : a.item;
        const counts = haveByQuest.get(`${dest}/${a.quest_name}`)?.get(item);
        const need = a.type === "add_task_count" ? Number(a.count) : 1;
        if (!counts?.has(need)) {
          errors.push(`${path} (${a.type}): у квеста ${dest}/${a.quest_name} нет have_items ${a.item} ${need}`);
        }
        break;
      }
      case "enable_bug_item": case "reset_bug_item":
        if (!dropItems.has(a.item)) errors.push(`${path} (${a.type}): предмет ${a.item} не выпадает из вредителей`);
        break;
      case "add_weapon":
        if (!weapons.has(a.name)) errors.push(`${path} (${a.type}): оружие ${a.name} не найдено в weapons`);
        break;
      case "add_items": case "remove_items":
        for (const n of names(a.name)) if (!knownItems.has(n)) errors.push(`${path} (${a.type}): неизвестный предмет ${n}`);
        break;
      case "enable_buy_vegetation": case "disable_buy_vegetation": case "add_vegetation": case "remove_vegetation":
        for (const n of names(a.name)) if (!vegetations.has(n)) errors.push(`${path} (${a.type}): неизвестное растение ${n}`);
        break;
      case "enable_town": case "disable_town": case "enable_farm": case "disable_farm":
        for (const n of names(a.name)) if (!locationIds.has(n)) errors.push(`${path} (${a.type}): неизвестная локация ${n}`);
        break;
      case "set_pests_key":
        if (a.key && !rec.waveKeys.has(a.key)) errors.push(`${path} (${a.type}): ключ ${a.key} не встречается в волнах ${loc}`);
        break;
      default:
        break;
    }
  }
  return errors;
}
