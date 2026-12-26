// Чистая логика волн и строк вредителей без Pixi: разбор спецификаций, фильтр сложности и BugArriver.
import type { Rules } from "./rules";
import { defaultRandom, type Random, randomInt } from "./rng";

/** Модификаторы вредителя из строки волны или горна (exe 0x401fa0): @уровень, *жизнь, #скорость, $призы, +атака. */
export interface BugMods {
  level: number;
  life: number;
  speed: number;
  prizes: number;
  attack: number;
}

/**
 * Годна ли строка волны/горна для сложности (exe 0x419650, точное правило): на сложном подходят все строки;
 * на лёгком — все, кроме начинающихся с точного «hardcore-» (приставки без «-» годны для любой сложности;
 * опечатка данных «hardocre-» под это правило не подпадает). Для волн правила применяет экспортёр:
 * bugs — набор лёгкого (без hardcore), specs — все записи с mode.
 */
export function bugForDifficulty(spec: string, difficulty: string) {
  if (difficulty === "hardcore") return true;
  return !spec.trim().startsWith("hardcore-");
}

/**
 * Строка вредителя «casual-snail!@1*2$3»: приставка сложности, имя и модификаторы после «!» (exe 0x41bad0, 0x4197a0).
 * Числа — после своего символа: @ и $ целые, * # + дробные (по умолчанию 1). Модификаторы действуют, только если @ > 0.
 * bang — была ли в строке «!» (exe 0x4197a0 ищет символ в строке): такой вредитель не замирает на время анимации удара.
 */
export function parseBugSpec(spec: string): { name: string; mods: BugMods | null; bang: boolean } {
  // приставка срезается в exe до первого '-' (0x40e2a0: find('-') → erase(0, idx+1) перед поиском определения root/bugs/<имя>),
  // а не по списку известных приставок — «hardocre-» срезается так же
  const whole = spec.trim();
  const dash = whole.indexOf("-");
  const raw = dash >= 0 ? whole.slice(dash + 1) : whole;
  const bang = raw.includes("!");
  const bangAt = raw.indexOf("!");
  const name = (bangAt >= 0 ? raw.slice(0, bangAt) : raw).replace(/[^a-z_0-9].*$/, "");
  const num = (ch: string, def: number) => {
    const m = raw.match(new RegExp(`\\${ch}(-?[0-9]*\\.?[0-9]+)`));
    return m ? Number(m[1]) : def;
  };
  const level = Math.trunc(num("@", 0));
  if (level <= 0) return { name, mods: null, bang };
  return { name, mods: { level, life: num("*", 1), speed: num("#", 1), prizes: Math.trunc(num("$", 0)), attack: num("+", 1) }, bang };
}

/** Состояние волн одной фермы. В сохранение записывается только номер следующей волны. */
export interface ArriverState {
  /** Номер следующей волны. */
  next: number;
  /** До начала следующей волны, с. */
  wait: number;
  /** Группы текущей волны: ещё не вышедшие вредители и пауза после группы. */
  groups: { bugs: string[]; delay: number; wait: number }[];
}

export function newArriverState(): ArriverState {
  return { next: 0, wait: 0, groups: [] };
}

/**
 * Появление вредителей по волнам bug_arriver (exe: BugArriver: обновление 0x41b870, чтение правил 0x41b000,
 * выбор волны 0x41c400). Волны идут по кругу, а не по одной на день. У группы все вредители выходят сразу
 * (по одному за кадр, в случайном порядке), затем пауза delay группы. Когда группы кончились, ждём delay волны —
 * но только пока на поле нет вредителей (0x40f570) — и запускаем следующую.
 * delay из XML — в секундах: 0x41b000 читает его через atof (по умолчанию 1,0), а 0x41b870 вычитает пришедший
 * dt напрямую из таймера группы (0x41ba0e: fld [eax+0x18]; fsub [ebp+8]; fstp [eax+0x18]); тот же dt идёт
 * в таймер подсказки вредителя (0x41beb0, 3 с). Паузы умножаются на whether/bug_arrive (в дождь 0,8 — чаще).
 * Прежние адреса 0x40ced0 / 0x40cda0 не относятся к BugArriver: это boost::function и std::streambuf::sbumpc.
 */
export class BugArriver {
  constructor(private readonly state: ArriverState) {}

  /**
   * Выбор следующей волны «Цветка Стихий» (exe 0x41c400): если номер вышел за последнюю волну — переход на wave_loop;
   * волны, чей ключ не равен ключу вредителей (set_pests_key), пропускаются; при выходе за конец во время пропуска —
   * на wave_loop − 1 при пустом ключе и на 0 при заданном (особые волны с ключом идут по кругу с начала). −1 — волны нет.
   */
  static pick(rules: Rules, s: ArriverState, key: string): number {
    const n = rules.waves.length;
    if (!n) return -1;
    const keys = rules.wave_keys ?? [];
    const loop = rules.wave_loop ?? 0;
    if (s.next > n - 1) s.next = loop;
    // в exe поиск без ограничения; здесь — не больше 2n шагов, чтобы ключ без своих волн не повесил игру
    for (let step = 0; (keys[s.next] ?? "") !== key; step++) {
      if (step > 2 * n) return -1;
      s.next += 1;
      if (s.next > n - 1) s.next = key === "" ? loop - 1 : 0;
    }
    const picked = s.next;
    s.next += 1;
    return picked;
  }

  /**
   * Конец дня: exe 0x42f670 → 0x41afc0/0x41c400 выбирает следующую волну и очищает текущие группы.
   * Порт очищает группы и ждёт 0: первая же проверка нового дня сама возьмёт следующую волну (с учётом ключа).
   */
  nextDay() {
    this.state.groups = [];
    this.state.wait = 0;
  }

  /** Имя вредителя, которому пора появиться (не больше одного за кадр), или null. */
  tick(rules: Rules, dt: number, fieldEmpty: boolean, arrive: number, key = "", difficulty = "casual", random: Random = defaultRandom): string | null {
    const s = this.state;
    const g = s.groups[0];
    if (!g) {
      if (!fieldEmpty) return null;
      s.wait -= dt;
      if (s.wait > 0) return null;
      const i = BugArriver.pick(rules, s, key);
      if (i < 0) return null;
      const wave = rules.waves[i] ?? [];
      s.wait = (rules.wave_delays?.[i] ?? 0) * arrive;
      // наборы по сложности (exe 0x419650): на сложном играются все записи волны (specs — включая casual-
      // и элитные «!@…»), на лёгком — готовый набор без hardcore-записей (bugs, его собирает экспортёр)
      s.groups = wave.map((x) => ({
        bugs: difficulty === "hardcore" ? x.specs.map((sp) => sp.name + sp.mods) : x.bugs.filter((sp) => bugForDifficulty(sp, difficulty)),
        delay: x.delay,
        wait: x.delay,
      }));
      return null;
    }
    if (!g.bugs.length) {
      g.wait -= dt;
      if (g.wait <= 0) s.groups.shift();
      return null;
    }
    const name = g.bugs.splice(randomInt(g.bugs.length, random), 1)[0];
    if (!g.bugs.length) g.wait = g.delay * arrive;
    return name;
  }
}
