// Движок квестов «Фермы Айрис»: условия и действия из xml/locations/location_1_quests.xml.
import type { Game } from "./state";
import { locationRules } from "./rules";

/** Условие квеста (enable_condition / active_if): атрибуты из XML приходят строками. */
export type Cond =
  | { type: "have_mark"; mark: string }
  | { type: "have_items"; name: string; count: string }
  | { type: "quest_status"; name: string; status: string }
  | { type: "have_empty_ridge" }
  | { type: "day_delay"; id: string; delay: string };

/** Действие квеста: дискриминированное объединение по type; обязательные атрибуты каждого вида. */
export type Action =
  // части квеста
  | { type: "enable_sub_quest" | "disable_sub_quest" | "next_sub_quest" | "open_next_sub_quest"; name: string }
  // метки
  | { type: "set_mark" | "reset_mark"; mark: string }
  | { type: "set_mark_if_mark"; condition_mark: string; mark: string }
  // снимок фермы перед испытанием
  | { type: "store_state" | "restore_state" }
  // переключатели магазина и ключ вредителей
  | { type: "enable_buy_well" | "enable_buy_water" | "enable_manual_work"; enable: string }
  | { type: "set_pests_key"; key: string }
  | { type: "enable_bug_item"; item: string; count: string }
  | { type: "reset_bug_item"; item: string }
  // журнал заданий (экран квестов)
  | { type: "add_quest"; person: string; quest_name: string; location?: string }
  | { type: "add_task"; item: string; quest_name: string; location?: string }
  | { type: "add_task_count"; item: string; count: string; quest_name: string; location?: string }
  | { type: "remove_quest" | "remove_all_task"; quest_name: string; location?: string }
  | { type: "update_quest_title"; quest_name: string; title_from: string; location?: string }
  | { type: "change_quest_person"; quest_name: string; person: string; location?: string }
  | { type: "set_quest_status"; status: string }
  // ферма, склад, магазин
  | { type: "set_barrels" | "set_boxes" | "set_max_barrels" | "set_max_boxes" | "set_money"; count: string }
  | { type: "remove_well"; count?: string }
  | { type: "add_well" }
  | { type: "set_ridges"; installed: string; not_installed: string }
  | { type: "add_items" | "remove_items"; name: string; count: string }
  | { type: "enable_buy_vegetation" | "disable_buy_vegetation" | "add_vegetation" | "remove_vegetation"; name: string }
  | { type: "remove_all_vegetations" | "clear_bouquets" }
  // волны, оружие, статуи, медали
  | { type: "enable_bug_wave" | "disable_bug_wave"; name: string }
  | { type: "add_weapon"; name: string }
  | { type: "add_owl" | "add_neptun" | "add_altar" | "add_horn" | "add_clock" }
  | { type: "add_dragon_medal1" | "add_dragon_medal2" | "add_dragon_medal3" }
  // Робин, города и фермы
  | { type: "enable_helper" | "disable_helper" }
  | { type: "enable_town" | "disable_town" | "enable_farm" | "disable_farm"; name: string };

/** Списки имён в атрибутах квестов: «p_romashka_1; p_romashka_2; …» (exe 0x412ce0). */
function nameList(v: string | undefined): string[] {
  return String(v ?? "").split(";").map((s) => s.trim()).filter(Boolean);
}

export interface DialogNode {
  kind: "phrase" | "question";
  talker: string;
  text: string;
  answers?: Answer[];
}

export interface Answer {
  text: string;
  active_if: Cond[];
  dialog: DialogNode[];
  actions: Action[];
}

export interface SubQuest {
  holder: string;
  header: string;
  dialog: DialogNode[];
  actions: Action[];
}

export interface Quest {
  header: string;
  enabled_sub_quests: string[];
  enable_condition: Cond[];
  sub_quests: Record<string, SubQuest>;
}

/** Сохраняемое состояние квестов. */
export interface QuestState {
  enabled: Record<string, string[]>;
  status: Record<string, string>;
  /** Устарело: метки теперь общие для всех локаций (Game.marks); поле нужно старым сохранениям. */
  marks?: string[];
  /** day_delay: день, когда условие впервые стало выполнимым. */
  delays: Record<string, number>;
  /** Устаревшее поле старых сохранений (переносится и удаляется при загрузке). */
  unlocks?: string[];
  /** Предметы квестов (не плоды и не деньги): ракушки улиток и т. п. */
  /** Устарело: предметы квестов теперь общие (Game.items) — их приносят из одной локации в другую. */
  items?: Record<string, number>;
  /** enable_bug_item: сколько ещё предметов может выпасть из вредителей. */
  bugItems?: Record<string, number>;
  /** disable_bug_wave: названия вредителей, которые пока не появляются (enable_bug_wave возвращает их). */
  bugsOff?: string[];
  /** Устарело: Робин хранится в Game.helper (общий для всех ферм); поле нужно только старым сохранениям. */
  helper?: boolean;
  /** enable_buy_water: можно ли покупать воду (по умолчанию да). */
  waterBuy?: boolean;
  /** enable_manual_work: могут ли игрок поливать и собирать плоды сам (false — работает только Робин; экзамен в 3-й локации). */
  manualWork?: boolean;
  /** set_max_barrels / set_max_boxes: сколько уровней бочек и ящиков можно докупить (до этого числа включительно). */
  maxBarrels?: number;
  maxBoxes?: number;
  /** set_ridges: сколько грядок из начальных остаётся (installed) и сколько всего можно докупить (installed + not_installed). */
  ridgeCap?: number;
  saleCap?: number;
  /**
   * Журнал заданий (экран квестов): add_quest заводит запись «локация/квест» у персонажа, add_task / add_task_count —
   * строки заданий, remove_quest / remove_all_task их убирают. На ход квестов журнал не влияет (exe 0x482a6e…0x4837bb).
   */
  journal?: Record<string, JournalEntry>;
  /** set_pests_key: играют только волны с этим ключом (exe 0x480d7b, выбор волны 0x41c400); по умолчанию "". */
  pestsKey?: string;
  /** store_state: снимок фермы перед испытанием (exe 0x47ef60), restore_state возвращает его (0x47f9e0). */
  stored?: StoredState;
}

export interface JournalEntry {
  person: string;
  location: string;
  quest: string;
  /** item = "talk" — «поговорить»; иначе принести count штук item (прогресс — сколько их есть). */
  tasks: { item: string; count?: number }[];
  /** update_quest_title: заголовок берётся у этой части квеста. */
  titleFrom?: string;
}

/** Что сохраняет store_state: деньги, вода и уровни хранилищ, колодец, грядки, открытые города и фермы. */
export interface StoredState {
  gold: number;
  water: number;
  barrels: number;
  boxes: number;
  well: boolean;
  wellLevel: number;
  owlLevel?: number;
  statues?: Record<string, number>;
  boughtRidges: number[];
  /** Ключ вредителей, Робин и ограничения магазина, которые меняют квесты этапов (exe: снимок шире, 0x47ef60). */
  limits?: Pick<QuestState, "pestsKey" | "ridgeCap" | "saleCap" | "maxBarrels" | "maxBoxes" | "waterBuy" | "manualWork"> & { wellBuy: boolean; helper: boolean };
  world: { towns: Record<string, boolean>; farms: Record<string, boolean> };
}

export function newQuestState(quests: Record<string, Quest>): QuestState {
  return {
    enabled: Object.fromEntries(Object.entries(quests).map(([k, q]) => [k, [...q.enabled_sub_quests]])),
    status: {}, delays: {},
  };
}

export interface QuestHooks {
  /** Убрать все растения с грядок (remove_all_vegetations). */
  removeAllVegetations(): void;
  /** add_vegetation: посадить растение name на свободную грядку (false — места нет или такого растения нет). */
  addVegetation(name: string): boolean;
  /** remove_vegetation: убрать с грядок все растения name. */
  removeVegetation(name: string): void;
  /** Поставлена метка (set_mark): win — конец основной игры, показывается подсказка game_fin. */
  marked(mark: string): void;
  /** have_empty_ridge: есть ли свободная грядка. */
  hasEmptyRidge(): boolean;
  /** Номер текущей локации (для add_quest / add_task без атрибута location). */
  location(): number;
}

export class QuestEngine {
  constructor(
    readonly quests: Record<string, Quest>,
    private readonly game: Game,
    private readonly hooks: QuestHooks,
  ) {}

  private get st() {
    return this.game.quests;
  }

  // ---------------------------------------------------------------- условия

  private count(name: string) {
    // в 5-й локации деньги называются кристаллами: задачи просят «crystal», а тратят/проверяют «money»
    if (name === "money" || name === "crystal") return this.game.gold;
    if (this.game.storage.has(name)) return this.game.storage.get(name) ?? 0;
    // ветка дерева-идола считается предметом, когда выросла (have_items green_branch_3)
    if (this.game.rules.vegetations[name]) return this.game.countPlants(name);
    return this.game.items[name] ?? 0;
  }

  check(c: Cond, questName: string): boolean {
    switch (c.type) {
      case "have_mark":
        return this.game.hasMark(c.mark);
      case "have_items":
        return this.count(c.name) >= Number(c.count);
      case "quest_status":
        return (this.st.status[c.name] ?? "") === c.status;
      case "have_empty_ridge":
        return this.hooks.hasEmptyRidge();
      case "day_delay": {
        const key = `${questName}:${c.id}`;
        if (this.st.delays[key] === undefined) this.st.delays[key] = this.game.day;
        return this.game.day >= this.st.delays[key] + Number(c.delay);
      }
      default:
        return false;
    }
  }

  /**
   * Условия проверяются по порядку из XML до первого невыполненного (так в exe); day_delay запоминает день своей
   * первой проверки, поэтому отсчёт идёт с момента, когда выполнены условия, стоящие перед ним.
   */
  private enabledQuest(name: string) {
    const q = this.quests[name];
    // статус «done» — лишь флаг для условий других квестов: пока у квеста есть включённые части, они доступны
    // (в loc4 afterparty2/d2w ставит done и тут же включает d2e, который ставит метку dragon_sick)
    return q.enable_condition.every((c) => this.check(c, name));
  }

  answerActive(a: Answer, questName: string) {
    return a.active_if.every((c) => this.check(c, questName));
  }

  /** Задания, которые сейчас может выдать персонаж. */
  available(holder: string): { quest: string; sub: string; data: SubQuest }[] {
    const out = [];
    for (const [name, q] of Object.entries(this.quests)) {
      if (!this.enabledQuest(name)) continue;
      for (const sub of this.st.enabled[name] ?? []) {
        const data = q.sub_quests[sub];
        if (data?.holder === holder) out.push({ quest: name, sub, data });
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- действия

  /** Локация, куда игрока нужно перенести после разговора (отплытие: город текущей закрыт или игрок плывёт в город другой локации). */
  private travel: number | null = null;

  takeTravel() {
    const n = this.travel;
    this.travel = null;
    return n;
  }

  /** current — часть квеста, чьи действия выполняются (для next_sub_quest и disable_sub_quest без имени). */
  run(actions: Action[], questName: string, current = "") {
    const g = this.game;
    const st = this.st;
    const enable = (sub: string) => (st.enabled[questName] = [...new Set([...(st.enabled[questName] ?? []), sub])]);
    const disable = (sub: string) => (st.enabled[questName] = (st.enabled[questName] ?? []).filter((s) => s !== sub));
    const here = () => `location_${this.hooks.location()}`;
    // Журнал задания адресуется ключом «локация/квест». Задания могут добавлять/убирать записи другой локации
    // (location="location_4" из 1-й), поэтому ищем запись по всем состояниям и храним в состоянии её локации.
    const journalState = (location: string): QuestState => {
      const n = Number(location.replace("location_", ""));
      if (!Number.isFinite(n) || n < 1) return st;
      if (n === g.loc) return st;
      return (g.questStates[n] ??= newQuestState(locationRules(g.base, n).quests));
    };
    const findJournal = (location: string, name: string): JournalEntry | undefined => {
      const key = `${location}/${name}`;
      for (const s of Object.values(g.questStates)) {
        const e = s?.journal?.[key];
        if (e) return e;
      }
      return undefined;
    };
    const deleteJournal = (location: string, name: string) => {
      const key = `${location}/${name}`;
      for (const s of Object.values(g.questStates)) if (s?.journal) delete s.journal[key];
    };
    // «Да, я готова к отплытию» / «Да, поплыли!» (travel, wait_travel): после разговора игрок оказывается в городе другой локации,
    // а не остаётся в городе, который только что закрылся
    const sails = actions.some((x) => x.type === "disable_sub_quest" && (x.name === "travel" || x.name === "wait_travel"));
    if (sails || actions.some((x) => x.type === "disable_town" && x.name === here())) {
      const to = actions.find((x) => x.type === "enable_town" && x.name !== here());
      const n = to?.type === "enable_town" ? Number(to.name.replace("location_", "")) : 0;
      if (n) this.travel = n;
    }
    for (const a of actions) {
      switch (a.type) {
        case "enable_sub_quest":
          enable(a.name);
          break;
        // exe 0x5a8a11: пустое имя — текущая часть
        case "disable_sub_quest":
          disable(a.name || current);
          break;
        // exe 0x5a8ac8: включить названную часть и выключить текущую. open_next_sub_quest (0x5a8b89) делает то же
        // и ещё ставит новой части флаг +0x58; где флаг читается, не найдено — здесь не используется
        case "next_sub_quest":
        case "open_next_sub_quest":
          enable(a.name);
          if (current && current !== a.name) disable(current);
          break;
        // exe 0x481721: метка ставится, только если уже есть condition_mark (casual / hardcore — сложность)
        case "set_mark_if_mark":
          if (g.hasMark(a.condition_mark) && !g.marks.includes(a.mark)) {
            g.marks.push(a.mark);
            this.hooks.marked(a.mark);
          }
          break;
        case "store_state":
          st.stored = {
            gold: g.gold, water: g.water, barrels: g.barrels, boxes: g.boxes, well: g.well, wellLevel: g.wellLevel, statues: { ...g.statues },
            boughtRidges: [...g.boughtRidges], world: structuredClone(g.world),
            limits: {
              pestsKey: st.pestsKey, ridgeCap: st.ridgeCap, saleCap: st.saleCap, maxBarrels: st.maxBarrels, maxBoxes: st.maxBoxes,
              waterBuy: st.waterBuy, manualWork: st.manualWork, wellBuy: g.wellBuy, helper: g.helper,
            },
          };
          break;
        case "restore_state":
          st.pestsKey = st.stored?.limits?.pestsKey;
          if (st.stored) {
            const v = st.stored;
            Object.assign(g, { gold: v.gold, water: v.water, barrels: v.barrels, boxes: v.boxes, well: v.well, wellLevel: v.wellLevel ?? (v.well ? 1 : 0) });
            if (v.statues) g.statues = { ...v.statues };
            else if (v.owlLevel !== undefined) g.owlLevel = v.owlLevel;
            g.boughtRidges = [...v.boughtRidges];
            g.world = structuredClone(v.world);
            if (v.limits) {
              const { wellBuy, helper, ...rest } = v.limits;
              g.wellBuy = wellBuy;
              Object.assign(st, { ridgeCap: undefined, saleCap: undefined, maxBarrels: undefined, maxBoxes: undefined, waterBuy: undefined, manualWork: undefined }, rest);
              // exe 0x47f9e0: +0x9c хранит наличие Робина; restore удаляет или создаёт его заново
              if (helper !== undefined) g.helper = helper;
            }
          }
          break;
        // exe 0x483b34: атрибут enable (bool) читается в заранее обнулённый байт (0x5ac260) —
        // без атрибута покупка колодца запрещается
        case "enable_buy_well":
          g.wellBuy = a.enable !== "false";
          break;
        case "set_pests_key":
          st.pestsKey = a.key;
          break;
        case "add_quest": {
          const location = a.location || here();
          deleteJournal(location, a.quest_name);
          const js = journalState(location);
          (js.journal ??= {})[`${location}/${a.quest_name}`] = { person: a.person, location, quest: a.quest_name, tasks: [] };
          break;
        }
        case "add_task":
        case "add_task_count": {
          const e = findJournal(a.location || here(), a.quest_name);
          if (e) e.tasks.push(a.type === "add_task" ? { item: a.item } : { item: a.item, count: Number(a.count) });
          break;
        }
        case "remove_all_task": {
          const e = findJournal(a.location || here(), a.quest_name);
          if (e) e.tasks = [];
          break;
        }
        case "remove_quest":
          deleteJournal(a.location || here(), a.quest_name);
          break;
        // перестройка фермы на этапах квестов (3-я и 4-я локации: store_state → set_* → restore_state).
        // Диспетчер действий — 0x4808f0 (огромная цепочка сравнений имени узла). set_barrels 0x483dcd и
        // set_boxes 0x484015 ставят счётчик (count, без атрибута — 0x7fffffff) и уведомляют ферму
        // (0x4a9f80/0x47d2a0): бочки и ящики стоят на стандартных местах из XML. Цикл 0x483e79 у set_barrels
        // не расставляет бочки, а доливает воду: создаёт объекты Water (0x4bccd0) и добавляет в инвентарь
        // (0x44bb70), пока воды меньше вместимости бочек (0x4bcf60 → 0x470020 против 0x433110); лишнюю воду
        // не убирает. set_max_barrels 0x483d20 / set_max_boxes 0x483f68 — предел докупки.
        case "set_barrels":
          g.barrels = Number(a.count);
          g.water = Math.max(g.water, g.waterMax);
          break;
        case "set_boxes":
          g.boxes = Number(a.count);
          break;
        case "set_max_barrels":
          st.maxBarrels = Number(a.count);
          break;
        case "set_max_boxes":
          st.maxBoxes = Number(a.count);
          break;
        // exe атрибутов не читает: remove_well (0x48229c → 0x433560) убирает колодец целиком — count="1"
        // в данных игнорируется; add_well (0x482312 → 0x4334b0) ставит колодец заново, только если его нет
        // (проверка 0x436f90) — базовый
        case "remove_well":
          g.well = false;
          g.wellLevel = 0;
          break;
        case "add_well":
          if (!g.well) {
            g.well = true;
            g.wellLevel = 1;
          }
          break;
        case "enable_buy_water":
          // exe 0x483bd8: тот же обнулённый байт — без атрибута покупка воды запрещается
          st.waterBuy = a.enable !== "false";
          break;
        case "enable_manual_work":
          // exe 0x483c7c: без атрибута ручная работа запрещается
          st.manualWork = a.enable !== "false";
          break;
        case "set_ridges": {
          // exe 0x4840c2: installed — сколько грядок стоит, not_installed — сколько можно докупить
          // (0x44afc0 → уведомление 0x434f20)
          const at = g.rules.ridges.length;
          const installed = Number(a.installed);
          st.ridgeCap = Math.min(at, installed);
          st.saleCap = Math.max(0, installed - at) + Number(a.not_installed);
          g.boughtRidges = Array.from({ length: Math.max(0, Math.min(installed - at, g.rules.ridges_for_sale.length)) }, (_, i) => i);
          break;
        }
        // exe 0x4809b5 → 0x44b430: запись о предмете в списке падающих обнуляется — предмет перестаёт падать
        // (инвентарь не трогается)
        case "reset_bug_item":
          g.bugItems[a.item] = 0;
          break;
        case "update_quest_title": {
          const e = findJournal(a.location || here(), a.quest_name);
          if (e) e.titleFrom = a.title_from;
          break;
        }
        case "change_quest_person": {
          const e = findJournal(a.location || here(), a.quest_name);
          if (e) e.person = a.person;
          break;
        }
        case "add_dragon_medal3":
          g.trophyBook.award("dragon_medal", 3);
          break;
        case "add_weapon":
          if (!g.weapons.includes(a.name)) g.weapons.push(a.name);
          break;
        // exe 0x433670 (сова), 0x433720 (Нептун), 0x4337d0 (алтарь), 0x433880 (часы), горн — те же: пока уровень статуи меньше числа уровней
        // (3, у часов 2), она получает +1 уровень бесплатно. Квесты (magic_statue, detective_second, chief_altar, horn, clock) выдают так
        // первый уровень, а метки shop_<вид>_2 / _3, которые они ставят следом, открывают докупку следующих
        case "add_owl":
        case "add_neptun":
        case "add_altar":
        case "add_horn":
        case "add_clock": {
          const kind = a.type.slice(4);
          if (kind === "owl") g.owl = true;
          g.statues[kind] = Math.min(g.rules.statues?.[kind]?.levels.length ?? 3, (g.statues[kind] ?? 0) + 1);
          break;
        }
        // медали дракона (exe 0x481307/0x481400): берётся медаль «dragon_medal» (0x4f58e0) и проверяется уровень (0x4f6a70):
        // medal1 — награда, только если уровня ещё нет (ja → пропустить); medal2 — только если уровень ≤ 1 (cmp 1, ja).
        // Награда 0x44b040 кладёт медаль в список +0x1d8 (439210 — вставка), а ступень/счётчик растёт отдельно (0x4f6a50).
        case "add_dragon_medal1":
        case "add_dragon_medal2":
          g.medals[a.type] = (g.medals[a.type] ?? 0) + 1;
          g.trophyBook.award("dragon_medal", a.type === "add_dragon_medal1" ? 1 : Math.min(3, (g.trophies.dragon_medal?.level ?? 0) + 1));
          break;
        case "set_quest_status":
          st.status[questName] = a.status;
          // выполненная часть закрывается: иначе персонаж снова предлагает то же задание (например, «50 монет на сыщика»),
          // а запись в журнале остаётся висеть; названные далее enable_sub_quest / next_sub_quest включат следующую часть
          if (a.status === "done") {
            if (current) disable(current);
            deleteJournal(here(), questName);
          }
          break;
        case "set_mark":
          // в квесте горна (loc4) есть два set_mark с пустым именем — это данные игры, метка без имени ничего не значит
          if (a.mark && !g.marks.includes(a.mark)) {
            g.marks.push(a.mark);
            this.hooks.marked(a.mark);
          }
          break;
        case "reset_mark":
          g.marks = g.marks.filter((m) => m !== a.mark);
          break;
        // exe 0x480a21 → 0x44be90 (money) / 0x44bb70 (items): только меняет деньги/инвентарь, без всплывашки.
        // exe: name — список через «;», действие применяется к каждому (0x412ce0)
        case "add_items": {
          const n = Number(a.count);
          for (const name of nameList(a.name)) {
            if (name === "money" || name === "crystal") g.gold += n;
            else if (g.rules.products[name]) g.storage.set(name, (g.storage.get(name) ?? 0) + n);
            else g.items[name] = (g.items[name] ?? 0) + n;
          }
          break;
        }
        case "remove_items": {
          const n = Number(a.count);
          for (const name of nameList(a.name)) {
            if (name === "money" || name === "crystal") g.gold = Math.max(0, g.gold - n);
            else if (g.rules.products[name]) g.storage.set(name, Math.max(0, (g.storage.get(name) ?? 0) - n));
            else g.items[name] = Math.max(0, (g.items[name] ?? 0) - n);
          }
          break;
        }
        case "set_money":
          g.gold = Number(a.count);
          break;
        case "enable_buy_vegetation":
          for (const name of nameList(a.name)) if (!g.seeds.includes(name)) g.seeds.push(name);
          break;
        case "disable_buy_vegetation":
          for (const name of nameList(a.name)) g.seeds = g.seeds.filter((s) => s !== name);
          break;
        case "add_vegetation":
          for (const name of nameList(a.name)) this.hooks.addVegetation(name);
          break;
        case "remove_vegetation":
          for (const name of nameList(a.name)) this.hooks.removeVegetation(name);
          break;
        // Волны в данных безымянные (wave.0…); по exe enable/disable_bug_wave принимают name — здесь это имя вредителя.
        case "enable_bug_wave":
          st.bugsOff = (st.bugsOff ?? []).filter((b) => b !== a.name);
          break;
        case "disable_bug_wave":
          st.bugsOff = [...new Set([...(st.bugsOff ?? []), a.name])];
          break;
        case "remove_all_vegetations":
          this.hooks.removeAllVegetations();
          break;
        // exe 0x481871: enable_helper только создаёт Робина (0x4c6ce0/0x45a5f0) — без окна и надписи.
        // Оба действия пишут в общий объект игры (+0x58c), поэтому Робин не привязан к текущей ферме.
        case "enable_helper":
          g.helper = true;
          break;
        case "disable_helper":
          g.helper = false;
          break;
        case "clear_bouquets":
          // испытания детектива начинают ферму заново: заказы букетов и собранные цветы пропадают
          g.bouquets = { next: 0, orders: [], done: 0 };
          break;
        case "enable_bug_item":
          // exe 0x480926 → 0x44b550: запись создаётся или обновляется — лимит назначается, а не прибавляется
          g.bugItems[a.item] = Number(a.count);
          break;
        case "enable_town":
        case "disable_town":
          // name — список через «;» («location_1; location_3; location_4»): exe разбивает его (0x412ce0) и применяет к каждому (0x44b1b0)
          for (const name of nameList(a.name)) g.world.towns[name] = a.type === "enable_town";
          break;
        case "enable_farm":
        case "disable_farm":
          for (const name of nameList(a.name)) g.world.farms[name] = a.type === "enable_farm";
          break;
      }
    }
    g.changed();
  }
}
