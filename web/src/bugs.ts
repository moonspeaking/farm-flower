// Вредители на ферме и помощник Робин: отрисовка, анимации и звук.
// Навигация/поедание — bug-ai.ts, поведение Робина — helper-ai.ts; параметры из properties_ru.xml.
import { AnimatedSprite, Circle, Container, Rectangle, Sprite, Texture } from "pixi.js";
import { advanceSprite } from "./anim";
import { audio } from "./audio";
import { BugBrain } from "./bug-ai";
import { IconRow } from "./effects";
import { HelperBrain, type HelperHooks, type HelperWorld } from "./helper-ai";
import { type PathGrid, footprintOf } from "./pathgrid";
import type { RidgeView } from "./ridge";
import type { BugMods } from "./bug-arriver";
import { applyBugMods, baseBugStats, comboTargetHit, comboTargetPos } from "./bug-model";
import type { Random } from "./rng";
import type { BugDef, Rules } from "./rules";
import type { Game } from "./state";
import { hasImage, image, pop, tex } from "./ui";

const DIRS = ["right", "right_down", "down", "right_up", "up"] as const;
const framesCache = new Map<string, Texture[]>();

/** Кадры из вертикальной полосы оригинала: anim_rows кадров друг под другом. */
function frames(folder: string, anim: string, dir: string, rows: number): Texture[] {
  const key = `bug_${folder}_${anim}_${dir}`;
  let list = framesCache.get(key);
  if (!list) {
    const t = tex(key);
    const h = Math.floor(t.height / rows);
    list = Array.from({ length: rows }, (_, i) => new Texture({ source: t.source, frame: new Rectangle(0, i * h, t.width, h) }));
    framesCache.set(key, list);
  }
  return list;
}

/** Кадры ауры уровня (@, exe 0x402040 → properties.xml root/aura/aura_N): полоса rows=12 кадров, play_time 1 с. */
function auraFrames(level: number): Texture[] {
  const key = `aura_${level}`;
  let list = framesCache.get(key);
  if (!list) {
    const t = tex(key);
    const rows = 12;
    const h = Math.floor(t.height / rows);
    list = Array.from({ length: rows }, (_, i) => new Texture({ source: t.source, frame: new Rectangle(0, i * h, t.width, h) }));
    framesCache.set(key, list);
  }
  return list;
}

/** Направление полосы по вектору движения; левые — зеркальные правым. */
function direction(dx: number, dy: number): { dir: (typeof DIRS)[number]; flip: boolean } {
  const flip = dx < 0;
  const a = Math.atan2(dy, Math.abs(dx)); // от -π/2 (вверх) до π/2 (вниз)
  const deg = (a * 180) / Math.PI;
  const dir = deg < -67.5 ? "up" : deg < -22.5 ? "right_up" : deg < 22.5 ? "right" : deg < 67.5 ? "right_down" : "down";
  return { dir, flip };
}

/** Анимированный персонаж с полосами кадров по направлениям. */
class Actor extends Container {
  protected readonly view: AnimatedSprite;
  protected anim = "";
  protected dir: string = "down";

  /** Глубина для сортировки на ферме — по ногам персонажа. */
  get depth() {
    return this.y;
  }

  constructor(protected def: BugDef) {
    super();
    this.view = new AnimatedSprite({ textures: [Texture.EMPTY], autoUpdate: false });
    this.view.anchor.set(0.5, 0.9);
    this.addChild(this.view);
  }

  /** Кадры идут по игровому времени, а не по таймеру Pixi: на паузе персонаж замирает. */
  protected advance(dt: number) {
    advanceSprite(this.view, dt);
  }

  protected play(anim: string, dx = 0, dy = 0, force = false) {
    const a = this.def.anims[anim] ?? this.def.anims.stand;
    if (dx || dy) {
      const d = direction(dx, dy);
      this.view.scale.x = d.flip ? -1 : 1;
      if (d.dir !== this.dir) force = true;
      this.dir = d.dir;
    }
    if (anim === this.anim && !force) return;
    this.anim = anim;
    this.view.textures = frames(this.def.folder, this.def.anims[anim] ? anim : "stand", this.dir, a.rows);
    // play_time — длительность всей полосы
    this.view.animationSpeed = a.rows / a.time / 60;
    this.view.loop = a.loop;
    this.view.gotoAndPlay(0);
  }
}

export interface BugEvents {
  ridges(): RidgeView[];
  /** Сетка проходимости фермы (стены, колодец, бочки, ящики, грядки). */
  grid(self?: Bug): PathGrid;
  say(text: string, x: number, y: number): void;
  /** Вредитель убит (byHelper — Робином): опыт, счётчики особых умений, звук. */
  killed(bug: Bug, byHelper: boolean): void;
  /** Вредитель получил удар. */
  hurt(bug: Bug): void;
  /** Вредитель укусил растение. */
  bit(bug: Bug): void;
  /** Множитель жизни вредителей сложности (bug_life, exe 0x40eb60: жизнь = жизнь из bugs × множитель). */
  lifeK?: number;
  /** Из вредителя может выпасть предмет (если квест включил enable_bug_item). */
  drop(item: string, x: number, y: number): void;
  /** ГПСЧ игры (детерминированный). */
  random: Random;
}

export class Bug extends Actor {
  /** Через сколько секунд после появления показать подсказку «bug» (exe: поле +0x3c = 3,0). */
  hintIn = 3;
  life: number;
  maxLife: number;
  dead = false;
  private readonly hearts: IconRow;
  private readonly brain = new BugBrain<RidgeView>();
  /** Сколько ещё вредитель стоит на месте (анимация удара / превращения улитки). */
  private busy = 0;
  /** Во что превратится после анимации reincorn (улитка без панциря). */
  private reincornTo = "";
  /** Свойства этого вредителя (из bugs + модификаторы): скорость, атака, опыт за убийство. */
  speed: number;
  attack: number;
  exp: number;
  /** Мишень серии ударов (exe: флаг +0x8a, точка +0x64): левый верх в своих координатах вредителя. */
  private comboMark: Sprite | null = null;
  /** Гарантированных призов при смерти ($, exe поле +0x6c+0xc) и множитель приза (prize_k, поле +0x100). */
  prizes = 0;
  prizeMul: number;
  /** Уровень модификатора (@). */
  bugLevel = 0;
  /**
   * Флаг «!» из строки волны (exe поле +0x8b, сеттер 0x410560): вредитель не замирает на время анимации удара —
   * в exe тик спрайта 0x58e8d0 (движение, укусы, звуки) пропускается, только пока играет анимация удара
   * (флаг +0x88, снимается по её концу 0x40fbde), а у «!»-вредителя он продолжается.
   */
  hasBang = false;
  /** Аура уровня (@, exe поле +0x1fc): играет, пока вредитель жив. */
  private aura: AnimatedSprite | null = null;
  /** Ролики-оверлеи (анимация удара «!»-вредителей): тикают по игровому времени, снимаются по концу. */
  private overlays: AnimatedSprite[] = [];

  /** Анимация удара отдельным роликом поверх основного спрайта (как список +0x174 в exe). */
  private playHitOverlay() {
    const a = this.def.anims.hit;
    if (!a) return;
    const ov = new AnimatedSprite({ textures: frames(this.def.folder, "hit", this.dir, a.rows), autoUpdate: false });
    ov.anchor.set(0.5, 0.9);
    ov.animationSpeed = a.rows / a.time / 60;
    ov.loop = false;
    ov.gotoAndPlay(0);
    this.addChild(ov);
    this.overlays.push(ov);
  }

  constructor(
    public kind: string,
    private readonly rules: Rules,
    private readonly events: BugEvents,
    x: number,
    y: number,
  ) {
    super(rules.bugs[kind]);
    const stats = baseBugStats(this.def, events.lifeK ?? 1);
    this.life = stats.life;
    this.maxLife = stats.maxLife;
    this.speed = stats.speed;
    this.attack = stats.attack;
    this.exp = stats.exp;
    this.prizeMul = stats.prizeMul;
    // progresses: сердечки над вредителем (attack_bug, у сильных — attack_bug_strong), смещение (0; −50)
    const strong = this.maxLife >= rules.strong_heart;
    const pr = rules.progresses[strong ? "attack_bug_strong" : "attack_bug"];
    this.hearts = new IconRow(pr.image, pr.max, 0, 1);
    this.hearts.position.set(pr.offset[0], pr.offset[1]);
    this.addChild(this.hearts);
    this.position.set(x, y);
    this.eventMode = "static";
    this.cursor = "attack";
    const r = this.def.click_radius ?? 25;
    this.hitArea = { contains: (px: number, py: number) => px * px + (py + r) * (py + r) < r * r * 1.6 };
    this.play("move", x < 400 ? 1 : -1, 0, true);
  }

  /**
   * Модификаторы (exe 0x40e0a0): жизнь × *; опыт = ⌊опыт · (1 + * / 3 + # / 3)⌋; скорость = round(скорость · #);
   * атака = round(атака · +); $ — сколько гарантированных призов выпадет при смерти.
   */
  applyMods(m: BugMods) {
    this.bugLevel = m.level;
    if (m.level > 0) {
      // Аура уровня (exe 0x402040 → properties.xml root/aura/aura_N): полоса 12 кадров, play_time 1 с,
      // offset "-45;-20" — левый верхний угол кадра относительно точки вредителя (exe поле +0x80/+0x84).
      if (hasImage(`aura_${m.level}`)) {
        const aura = new AnimatedSprite({ textures: auraFrames(m.level), autoUpdate: false });
        aura.animationSpeed = aura.textures.length / 60; // 12 кадров за play_time 1 с
        aura.loop = true;
        aura.gotoAndPlay(0);
        aura.position.set(-45, -20);
        this.addChildAt(aura, 0);
        this.aura = aura;
      } else {
        const lbl = pop(`@${m.level}`, "bonus_events_white", 0xffd700);
        lbl.position.set(0, -80);
        this.addChild(lbl);
      }
    }
    applyBugMods(this, m);
  }

  /**
   * Новая мишень серии (exe 0x410070): случайная точка (rand % (2r − 25)) по обеим осям в квадрате радиуса нажатия
   * (центр — середина зоны нажатия). Картинка root/bug/target.
   */
  setComboTarget() {
    this.comboMark ??= this.addChild(new Sprite(tex("bug_target")));
    this.comboMark.position.set(...comboTargetPos(this.def.click_radius ?? 25, this.events.random));
  }

  clearComboTarget() {
    this.comboMark?.destroy();
    this.comboMark = null;
  }

  /** Попадание по мишени: квадрат 25 × 25 от её левого верхнего угла (exe 0x430d19). Мишени нет — любое попадание. */
  hitsComboTarget(lx: number, ly: number) {
    return comboTargetHit(this.comboMark, lx, ly);
  }

  /** Удар: игрок (оружие simple_sword и умения) или Робин. */
  hit(n: number, byHelper = false, hold = 0) {
    if (this.dead || this.reincornTo) return;
    this.life -= n;
    this.hearts.set(this.life > 0 ? (this.life / this.maxLife) * this.hearts.max : 0);
    this.events.hurt(this);
    if (this.life > 0) {
      if (this.hasBang) {
        // «!»-вредитель (exe +0x8b) не замирает: анимация удара играется отдельным роликом (+0x174), поведение продолжается
        this.playHitOverlay();
      } else {
        this.play("hit", 0, 0, true);
        // hold — сколько ещё держать вредителя на месте: Робин бьёт реже, чем длится анимация удара, и между ударами вредитель не должен уходить
        this.busy = Math.max(this.def.anims.hit?.time ?? 0.3, hold);
      }
      return;
    }
    if (this.def.reincorn) {
      // хитрая улитка теряет панцирь и бежит дальше уже без него
      this.reincornTo = this.def.reincorn;
      this.play("reincorn", 0, 0, true);
      this.busy = this.def.anims.reincorn?.time ?? 1;
      this.dropItem();
      this.hearts.set(0);
      audio.play("bug_changing");
      return;
    }
    this.dropItem();
    this.dead = true;
    this.hearts.set(0);
    this.events.killed(this, byHelper);
  }

  private dropItem() {
    if (this.def.items) this.events.drop(this.def.items, this.x, this.y);
  }

  update(dt: number) {
    this.advance(dt);
    if (this.aura) advanceSprite(this.aura, dt);
    for (let i = this.overlays.length - 1; i >= 0; i--) {
      const ov = this.overlays[i];
      advanceSprite(ov, dt);
      if (!ov.playing) {
        ov.destroy();
        this.overlays.splice(i, 1);
      }
    }
    if (this.dead) {
      this.alpha -= dt * 2;
      if (this.alpha <= 0) this.destroy({ children: true });
      return;
    }
    if (this.busy > 0) {
      this.busy -= dt;
      if (this.busy > 0) return;
      if (this.reincornTo) {
        this.kind = this.reincornTo;
        this.def = this.rules.bugs[this.reincornTo];
        const base = baseBugStats(this.def, this.events.lifeK ?? 1);
        this.life = base.life;
        this.maxLife = base.maxLife;
        this.speed = base.speed;
        this.attack = base.attack;
        this.exp = base.exp;
        this.reincornTo = "";
      }
      this.anim = "";
      return;
    }
    this.brain.validateTarget();
    if (this.brain.attacking && this.brain.target) {
      // ест: каждый кадр растение теряет attack·dt жизни, урон идёт непрерывно
      const res = this.brain.eat(this.brain.target, this.x, dt, this.def.anims.eat?.time ?? 1, this.attack);
      this.play("eat", res.headTo, 0);
      if (res.biteSound) this.events.bit(this); // звук bug_attack раз в проход анимации
      return;
    }
    // выбор цели (0x4b2620): случайное растение, путь до клетки рядом с ним; без цели — блуждание (0x4b23d0)
    if (!this.brain.target && this.brain.retry <= 0) {
      this.brain.chooseTarget(this.x, this.y, this.events.ridges(), this.events.grid(this), this.events.random);
    }
    this.brain.retry -= dt;
    const moved = this.brain.follow(this.x, this.y, this.speed, dt, this.events.grid(this));
    this.x = moved.x;
    this.y = moved.y;
    if (moved.moved) this.play("move", moved.dx, moved.dy);
  }

  /** Занятые вредителем клетки: вокруг следующей путевой точки, а без пути — вокруг текущей клетки (0x4b2290). */
  footprint(): [number, number, number] {
    return footprintOf(this.x, this.y, this.brain.path, this.def.obst_radius ?? 25);
  }
}

/**
 * Помощник Робин (common/helper). Поведение и задачи — в helper-ai.ts; здесь отрисовка, иконка мысли,
 * шкала жажды и клики.
 */
export class Helper extends Actor {
  private readonly brain: HelperBrain<RidgeView, Bug>;
  private readonly hooks: HelperHooks;
  private readonly icon: Sprite;
  private readonly drops: IconRow;

  /** Нажали на Робина — Farm решает, можно ли напоить (нужна вода). */
  onClick: () => void = () => undefined;

  get boosted() {
    return this.brain.boosted;
  }

  get canBoost() {
    return this.brain.canBoost;
  }

  /** Робин улетел до конца дня. */
  get gone() {
    return this.brain.gone;
  }

  /** Хочет пить (только на сложном). */
  get thirsty() {
    return this.brain.thirsty;
  }

  /** Робин летает над растениями и вредителями — рисуется поверх всего на ферме. */
  get depth() {
    return 1e6;
  }

  constructor(private readonly rules: Rules, private readonly game: Game, home: [number, number]) {
    super(rules.bugs.helper);
    this.position.set(...home);
    this.brain = new HelperBrain<RidgeView, Bug>(home, {
      def: rules.helper,
      difficulty: game.difficulty,
      random: () => game.rng.next(),
      skill: (s) => game.skills[s],
      speedBonus: (kind) => {
        if (kind === "pour") return game.bonus("helper_pour", "helper_pour_speed");
        if (kind === "product") return game.bonus("helper_product", "helper_product_speed");
        if (kind === "attack") return game.bonus("helper_attack", "helper_attack_speed");
        return 0;
      },
      attackBonus: () => game.bonus("helper_attack", "helper_attack"),
    });
    this.hooks = {
      play: (anim, dx, dy) => this.play(anim, dx, dy),
      showIcon: (kind) => this.showIcon(kind),
    };
    this.icon = image("helper_attack_icon");
    // мысль рисуется в натуральную величину (62 × 78) в точке icon_offset от Робина
    this.icon.position.set(...this.rules.helper.icon_offset);
    this.icon.visible = false;
    this.addChild(this.icon);
    const hunger = rules.progresses.helper_hunger;
    this.drops = new IconRow(hunger.image, hunger.max);
    this.drops.position.set(...hunger.offset);
    this.addChild(this.drops);
    // нажатие по Робину (click_radius): напоить, если хочет пить
    this.eventMode = "static";
    this.hitArea = new Circle(0, -30, rules.helper.click_radius);
    this.on("pointertap", (e) => {
      e.stopPropagation();
      this.onClick();
    });
    this.play("stand", 0, 1, true);
  }

  /** Напоить Робина: жажда начинается заново. */
  drink() {
    if (this.brain.drink()) this.drops.set(0);
  }

  /** Ускорение по нажатию (exe 0x4c8020). */
  boost() {
    this.brain.boost();
    audio.play("helper_click");
  }

  update(dt: number, bugs: Bug[], ridges: RidgeView[], onWater: (r: RidgeView) => void, grid: () => PathGrid) {
    if (!this.brain.gone) this.advance(dt);
    const world: HelperWorld<RidgeView, Bug> = {
      bugs,
      ridges,
      grid,
      water: onWater,
      storageFree: () => this.game.storageCount() < this.game.storageMax,
    };
    const flewAway = this.brain.update(dt, world, this.hooks);
    this.position.set(this.brain.x, this.brain.y);
    if (flewAway) this.drops.set(0);
    else if (this.brain.thirsty) this.drops.setValue(this.brain.hungerIn, this.brain.hungerTotal / 10);
  }

  /** Каждый день Робин начинает с одного и того же места — у дома — и сразу летит по делам или гулять.
   *  Счётчик нажатий день старта не сбрасывает (exe 0x4c75a0 не трогает +0x50/+0x80) — переносится. */
  startDay() {
    this.brain.startDay();
    this.position.set(this.brain.x, this.brain.y);
    this.drops.set(0);
    this.showIcon(null);
    this.play("stand", 0, 1, true);
  }

  /** Занятые Робином клетки (0x4545c0): как у вредителей, радиус — helper/radius. */
  footprint(): [number, number, number] {
    return this.brain.footprint(this.rules.helper.radius);
  }

  /** Между днями Робин отдыхает у дома (на экране его нет). */
  rest() {
    this.brain.rest();
    this.position.set(this.brain.x, this.brain.y);
    this.showIcon(null);
    this.play("stand", 0, 1, true);
  }

  private showIcon(kind: "attack" | "pour" | "product" | null) {
    this.icon.visible = !!kind;
    if (kind) this.icon.texture = tex(`helper_${kind}_icon`);
  }
}
