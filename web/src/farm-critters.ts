// Вредители, волны, Робин и метки-препятствия фермы: логика сцены без дневного таймера и наград.
import type { Container } from "pixi.js";
import { audio } from "./audio";
import { BugArriver, bugForDifficulty, newArriverState, parseBugSpec } from "./bug-arriver";
import { Bug, Helper } from "./bugs";
import type { FarmPrizes } from "./farm-prizes";
import { PathGrid } from "./pathgrid";
import type { RidgeView } from "./ridge";
import type { Rules } from "./rules";
import type { Game } from "./state";
import type { Tutorial } from "./tutorial";
import { image, toast } from "./ui";
import { wellDef } from "./well";

/** Где Робин начинает день: на 2-й и 4-й фермах исходная точка занята ящиками/бочками. */
const HELPER_HOME: Record<number, [number, number]> = { 2: [175, 315], 4: [200, 345] };

export interface FarmCrittersHost {
  readonly rules: Rules;
  readonly game: Game;
  readonly ridges: RidgeView[];
  readonly objects: Container;
  readonly ui: Container;
  readonly prizes: FarmPrizes;
  readonly tutorial: Tutorial;
  readonly markLayer: Container;
  gainExp(n: number, x: number, y: number): void;
  specific(kind: "attack" | "product", key: string, name: string): void;
  waterRidge(ridge: RidgeView, free?: boolean): void;
  isDay(): boolean;
  isPaused(): boolean;
}

export class FarmCritters {
  private readonly arriver: BugArriver;
  private bugs: Bug[] = [];
  private helper: Helper | null = null;
  private markShown = "";

  constructor(private readonly host: FarmCrittersHost) {
    this.arriver = new BugArriver((host.game.arrivers[host.rules.location] ??= newArriverState()));
  }

  /** Сетка проходимости: стены локации, колодец с ведром, купленные бочки/ящики, грядки, вредители и Робин. */
  pathGrid(self?: Bug | Helper): PathGrid {
    const { rules, game } = this.host;
    const grid = new PathGrid();
    for (const o of rules.obstacles) grid.add(o);
    const mark = this.activeMark();
    if (mark?.image) grid.add(mark);
    if (game.well) {
      grid.add(wellDef(rules, game));
      grid.add(wellDef(rules, game).pail);
    }
    rules.water_storage.slice(0, game.barrels).forEach((l) => grid.add({ position: l.obstacle, dimensions: l.dimensions }));
    rules.product_storage.slice(0, game.boxes).forEach((l) => grid.add({ position: l.obstacle, dimensions: l.dimensions }));
    for (const r of this.host.ridges) grid.add(r.place);
    // другие вредители занимают клетки вокруг следующей путевой точки (0x4b2290 → 0x446d40), свою клетку вредитель освобождает
    for (const b of this.bugs) if (b !== self && !b.dead) grid.addUnit(...b.footprint());
    // Робин занимает клетки так же (0x4545c0), сам себе не мешает
    if (this.helper && this.helper !== self && this.helper.visible) grid.addUnit(...this.helper.footprint());
    return grid;
  }

  /** Вредитель по строке волны или горна «snail!@1*2$3» (имя, модификаторы и флаг «!», exe 0x41bad0). */
  spawnBug(spec: string): Bug | null {
    const { name, mods, bang } = parseBugSpec(spec);
    const { rules, game, prizes, ui } = this.host;
    if (!rules.bugs[name]) return null;
    const [x, y] = game.rng.pick(rules.arrive_positions);
    const folder = rules.bugs[name].folder;
    const bug = new Bug(name, rules, {
      lifeK: game.difficultyRules.bug_life,
      ridges: () => this.host.ridges,
      grid: (self) => this.pathGrid(self),
      say: (s, sx, sy) => toast(ui, s, sx, sy),
      hurt: () => audio.play("bug_hit"),
      bit: () => audio.play("bug_attack"),
      killed: (b) => {
        audio.play("bug_die");
        const def = rules.bugs[b.kind];
        const key = def.folder;
        this.host.gainExp(b.exp, b.x, b.y - 40);
        game.trophyBook.bugKilled();
        // призы (exe 0x410300): $N — N гарантированных из всех ступеней, иначе один бросок по prizes_set фермы
        if (b.prizes > 0) for (let i = 0; i < b.prizes; i++) prizes.dropPrize(b.prizeMul, true, b.x, b.y);
        else prizes.dropPrize(b.prizeMul, false, b.x, b.y);
        this.host.specific("attack", key, rules.texts.bug_names[key] ?? key);
      },
      drop: (item, bx, by) => prizes.dropItem(item, bx, by),
      random: () => game.rng.next(),
    }, x, y + game.rng.between(-20, 20));
    // удар игрока: оружие simple_sword из items.xml + умение «борьба с вредителями» + особая атака по виду
    bug.on("pointertap", (e) => {
      e.stopPropagation();
      if (!this.host.isDay() || this.host.isPaused()) return;
      // урон = оружие · (1 + attack) · (1 + attack_specific_<вид>) — так в exe (0x415045)
      const dmg = rules.weapon_attack * (1 + game.bonus("attack", "attack")) * (1 + game.attackSpecificBonus(folder));
      bug.hit(dmg * prizes.comboHit(bug, e.getLocalPosition(bug)));
    });
    // «!» в строке (exe 0x4197a0 ставит флаг +0x8b вызовом 0x410560) — и без модификаторов тоже
    bug.hasBang = bang;
    if (mods) bug.applyMods(mods);
    this.bugs.push(bug);
    this.host.objects.addChild(bug);
    return bug;
  }

  /** Волна вредителей (disable_bug_wave: отключённые квестом виды не появляются). */
  tickArriver(dt: number) {
    const { rules, game } = this.host;
    const name = this.arriver.tick(rules, dt, !this.bugs.some((b) => !b.dead), rules.weather[game.weather]?.bug_arrive ?? 1,
      game.quests.pestsKey ?? "", game.difficulty, () => game.rng.next());
    if (name && !game.quests.bugsOff?.includes(parseBugSpec(name).name)) this.spawnBug(name);
  }

  /** Кадр вредителей; часы (slow) замедляют их анимации и укусы. */
  updateBugs(dt: number, slow: number) {
    for (const b of this.bugs) {
      b.update(dt * slow);
      // вредитель через 3 с после появления ставит в очередь подсказку «Это вредитель» (exe: таймер +0x3c = 3 в конструкторе Bug)
      if (b.hintIn > 0 && (b.hintIn -= dt) <= 0 && !b.dead) this.host.tutorial.show("bug", b.x, b.y - 40);
    }
    this.bugs = this.bugs.filter((b) => !b.destroyed);
  }

  updateHelper(dt: number, onWater: (r: RidgeView) => void) {
    this.helper?.update(dt, this.bugs, this.host.ridges, onWater, () => this.pathGrid(this.helper ?? undefined));
  }

  /** Робин работает только в течение дня, между днями его на ферме нет. */
  syncVisibility(day: boolean) {
    if (this.helper) this.helper.visible = day && !this.helper.gone;
  }

  /** Нептун: урон всем вредителям, но не насмерть (жизнь не ниже 0.1); prize_k — к множителю приза. */
  neptunHit(damage: number, prizeK: number) {
    for (const b of this.bugs) {
      if (b.dead || b.life <= 0.1) continue;
      b.hit(damage < b.life ? damage : b.life - 0.1);
      if (prizeK > 0) b.prizeMul += prizeK;
    }
  }

  /**
   * Метки-препятствия (marks_obstacle): показывается картинка последней поставленной метки списка; пока ни одна не поставлена —
   * первая (дерево-идол 5-й локации растёт по treemark_1…6).
   */
  private activeMark() {
    const list = this.host.rules.marks_obstacle ?? [];
    return [...list].reverse().find((m) => this.host.game.hasMark(m.mark)) ?? list[0] ?? null;
  }

  syncMarks() {
    const m = this.activeMark();
    if ((m?.mark ?? "") === this.markShown) return;
    this.markShown = m?.mark ?? "";
    this.host.markLayer.removeChildren().forEach((c) => c.destroy());
    if (!m?.image) return;
    const s = image(m.image);
    s.position.set(...m.position);
    this.host.markLayer.addChild(s);
  }

  /** Робин появляется после квеста слуги (enable_helper). */
  syncHelper() {
    const { game, rules, ui } = this.host;
    if (!game.helper && this.helper) {
      // disable_helper: Робин уходит с фермы
      this.helper.destroy({ children: true });
      this.helper = null;
    }
    if (!game.helper || this.helper) return;
    const helper = (this.helper = new Helper(rules, game, HELPER_HOME[rules.location] ?? [255, 285]));
    helper.visible = this.host.isDay();
    // нажатие по жаждущему Робину поит его (exe 0x430370 → 0x4c80b0): расходуется вода, срок жажды заводится заново
    helper.onClick = () => {
      if (!this.host.isDay()) return;
      if (!helper.thirsty) return helper.canBoost ? helper.boost() : undefined;
      if (game.water <= 0) return toast(ui, rules.texts.events?.no_water ?? "Нет воды", helper.x, helper.y - 80);
      game.water -= 1;
      game.changed();
      helper.drink();
      audio.play("vegetation_pour");
    };
    this.host.objects.addChild(this.helper);
  }

  /** Начало дня: Робин встаёт у дома и получает срок жажды. */
  startDay() {
    this.helper?.startDay();
  }

  /** Конец дня: вредители уходят, Робин отдыхает у дома. */
  clearDay() {
    for (const b of this.bugs) b.destroy({ children: true });
    this.bugs = [];
    this.helper?.rest();
  }

  /** Граница дней: BugArriver выбирает новую волну (exe 0x42f670). */
  nextDay() {
    this.arriver.nextDay();
  }

  /** Для горна: список разрешённых сложности строк вредителей. */
  hornSpecs(specs: string[]): string[] {
    return specs.filter((s) => bugForDifficulty(s, this.host.game.difficulty));
  }
}
