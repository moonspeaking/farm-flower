// Экран титров (CreditsScreen, exe 0x518aa0): открывается кнопкой version в главном меню — (25; 570), 38×25,
// стиль root/button_styles/version. Подписи у кнопки нет: exe читает ProductVersion из ресурса game.exe
// (0x6234f0), а у этой сборки ресурса VERSIONINFO нет, так что кнопка невидима, но кликабельна и открывает титры.
//
// Строки root/credits/@t%d перебираются по возрастанию номера до первой, начинающейся с «%» — t800="%end%"
// маркер конца, сама не показывается (0x518c44, 0x519da0). Шрифт root/credits/font (Dialog.txt), белый
// (0x5b7af0: 255;255;255). Одновременно не больше 5 строк (0x5191e3), новая каждые >1000 мс (0x47b380,
// порог 0x3e8; таймер заведён на 100 000 мс назад — 0x519d70 + 0x4c8d50 — поэтому первая строка сразу).
//
// Строки не поднимаются столбом, а идут горизонтально с чередованием направления (0x518720):
//   активных строк n, y = 50 + 90·n ([0x8890d0]=90, [0x8890c8]=50), n%2 == 0 — влево (старт x=900,
//   [0x889064]), n%2 == 1 — вправо (старт x=-100, [0x889068]), скорость 100 px/s ([0x888a80]).
// Жук — AnimationSpot из списка loading/@bugs (случайный, 0x518000), анимация root/bugs/<имя>/anims/move
// (play_time, кадры по anim_rows; anim_cols=1 в данных), картинка data/bugs/<имя>/move/right; для движения влево
// (n%2==0) exe делает зеркальную копию картинки (0x413f80). Позиция жука — верхний левый угол кадра.
// Текст — TextSpot: при n%2==0 x = жук.x + ширина кадра (текст справа от жука), при n%2==1
// x = жук.x - ширина текста (слева); y = жук.y + (высота кадра - высота текста)/2 (центр по вертикали).
// В exe текст и жук за один такт: сначала двигается float-pos строки, затем текст ставится по ПРЕДЫДУЩЕЙ
// целочисленной позиции жука, затем в конец такта жук переезжает в новую pos (с дробным остатком в отрисовке).
// Строка считается ушедшей по тексту: влево — text.x < -ширина текста; вправо — text.x - 800 > ширина текста
// (0x5188a3 / 0x518a2e, условие exe как есть). Ушедшие строки остаются в списке, пока не уйдут все (0x5190e0);
// тогда список очищается, а когда кончились и строки титров — индекс сбрасывается (0x51919b) и цикл повторяется.
// В каждом такте рисуется текст, затем жук (0x519408/0x51941e), а подсказка root/credits/@back — последней,
// поверх строк (0x51943a); её позиция: x = 400 - ширина/2 (0x518f10), y = 550 (0x226). Esc закрывает экран.
import { AnimatedSprite, Container, Rectangle, Texture } from "pixi.js";
import { advanceSprite } from "./anim";
import type { PopLabel } from "./popfont";
import type { Rules } from "./rules";
import { defaultRandom } from "./rng";
import { COLOR, hasImage, loadImages, pop, tex, W } from "./ui";

/** Список жуков заставки (properties_ru.xml loading/@bugs) — у каждой строки титров свой случайный. */
const LOADING_BUGS = [
  "boar",
  "bug",
  "etti",
  "frog",
  "gusenica",
  "helper",
  "kloun",
  "krab",
  "ladybird",
  "lemur",
  "parrot",
  "pchela",
  "snail",
  "spirit",
  "turtle",
];

interface BugKind {
  frames: Texture[];
  rows: number;
  /** play_time анимации move, с (длительность всей полосы). */
  time: number;
  frameW: number;
  frameH: number;
}

const frameCache = new Map<string, Texture[]>();

/** Кадры вертикальной полосы move/right: anim_rows кадров друг под другом. */
function bugKind(rules: Rules, name: string): BugKind | null {
  const def = rules.bugs[name];
  const move = def?.anims.move;
  if (!def || !move) return null;
  const folder = def.folder ?? name;
  const image = `bug_${folder}_move_right`;
  if (!hasImage(image)) return null;
  const t = tex(image);
  const rows = Math.max(1, Math.trunc(move.rows || 1));
  let frames = frameCache.get(image);
  if (!frames) {
    const h = Math.trunc(t.height / rows);
    frames = Array.from({ length: rows }, (_, i) => new Texture({ source: t.source, frame: new Rectangle(0, i * h, t.width, h) }));
    frameCache.set(image, frames);
  }
  return {
    frames,
    rows,
    time: move.time || 1,
    frameW: Math.trunc(t.width),
    frameH: Math.trunc(t.height / rows),
  };
}

interface CreditLine {
  parity: 0 | 1;
  /** Float-позиция жука (line+0x20 в exe). */
  posX: number;
  /** Целая позиция жука на начало такта — по ней ставится текст (0x518720). */
  bugX: number;
  bugY: number;
  frameW: number;
  frameH: number;
  textW: number;
  textH: number;
  done: boolean;
  text: PopLabel;
  bug: AnimatedSprite | null;
  row: Container;
}

export async function creditsScreen(parent: Container, rules: Rules, onClose: () => void) {
  const kinds: BugKind[] = [];
  await Promise.allSettled(
    LOADING_BUGS.map(async (name) => {
      const image = `bug_${rules.bugs[name]?.folder ?? name}_move_right`;
      try {
        await loadImages([image]);
      } catch {
        // картинки жука нет — он просто не участвует в выборе (как в exe при нулевом ресурсе)
        return;
      }
      const kind = bugKind(rules, name);
      if (kind) kinds.push(kind);
    }),
  );

  const layer = new Container();
  const credits = rules.texts.credits ?? { back: "", lines: [] };
  const stack = new Container();
  layer.addChild(stack);
  // В exe подсказка рисуется после строк (0x51943a), то есть поверх них.
  const hint = pop(credits.back.replace(/\\n/g, "\n"), "Dialog", COLOR.white, { align: "center" });
  hint.position.set(W / 2, 550); // 0x518f10: x = 400 - ширина/2; y = 550 (0x226)
  layer.addChild(hint);

  const lines: CreditLine[] = [];

  const spawn = (textStr: string) => {
    const active = lines.length;
    const parity = (active % 2) as 0 | 1;
    const y = active * 90 + 50; // [0x8890d0]=90, [0x8890c8]=50
    const xStart = parity === 0 ? 900 : -100; // [0x889064], [0x889068]
    const kind = kinds.length ? kinds[Math.floor(defaultRandom() * kinds.length)] : null;

    const row = new Container();
    const text = pop(textStr.replace(/\\n/g, "\n"), "Dialog", COLOR.white, { align: "left" });
    let bug: AnimatedSprite | null = null;
    if (kind) {
      bug = new AnimatedSprite({ textures: kind.frames, autoUpdate: false });
      bug.anchor.set(0, 0);
      bug.loop = true;
      bug.animationSpeed = kind.rows / kind.time / 60; // play_time — длительность всей полосы
      bug.gotoAndPlay(0);
      // влево (n%2==0) — зеркальная копия полосы move/right (0x413f80); разворачиваем вокруг левого края кадра
      if (parity === 0) bug.scale.x = -1;
    }
    row.addChild(text);
    if (bug) row.addChild(bug); // сначала текст, потом жук (0x519408 → 0x51941e)
    stack.addChild(row);

    const frameW = kind?.frameW ?? 0;
    const frameH = kind?.frameH ?? 0;
    const line: CreditLine = {
      parity,
      posX: xStart,
      bugX: xStart,
      bugY: y,
      frameW,
      frameH,
      textW: Math.trunc(text.textWidth),
      textH: Math.trunc(text.textHeight),
      done: false,
      text,
      bug,
      row,
    };
    lines.push(line);
  };

  const updateLine = (line: CreditLine, dt: number) => {
    // 1. движение float-позиции строки: 100 px/s (0x518756 / 0x5188ce)
    line.posX += (line.parity === 0 ? -1 : 1) * 100 * dt;

    // 2. текст ставится по текущей (предыдущей) целой позиции жука
    const textY = line.bugY + Math.trunc((line.frameH - line.textH) / 2);
    const textX = line.parity === 0 ? line.bugX + line.frameW : line.bugX - line.textW;
    line.text.position.set(textX, textY);

    // 3. флаг «ушла с экрана» по тексту (0x518855 / 0x5189df; для вправо условие из exe как есть)
    if (line.parity === 0) {
      if (textX < -line.textW) line.done = true;
    } else if (textX - W > line.textW) {
      line.done = true;
    }

    // 4. кадр анимации жука за dt (0x79cdb0 → 0x792110)
    if (line.bug) advanceSprite(line.bug, dt);

    // 5. жук переезжает в новую целую float-позицию; дробная часть в draw exe даёт плавное pos.x (0x7918b0)
    line.bugX = Math.trunc(line.posX);
    if (line.bug) {
      line.bug.x = line.parity === 0 ? line.posX + line.frameW : line.posX;
      line.bug.y = line.bugY;
    }
  };

  const clearLines = () => {
    for (const line of lines) {
      line.row.removeFromParent();
      line.row.destroy({ children: true });
    }
    lines.length = 0;
  };
  const allDone = () => lines.every((l) => l.done);

  const total = credits.lines.length;
  let index = 0;
  // elapsed в миллисекундах; сразу >1000, чтобы первая строка появилась в первом такте (0x519d70)
  let elapsed = 1e9;
  let last = performance.now();
  const MAX = 5;
  const step = (now: number) => {
    if (layer.destroyed) return;
    const dt = Math.min(Math.max((now - last) / 1000, 0), 0.1);
    last = now;
    elapsed += dt * 1000;

    // порядок обновления CreditsScreen (0x519170): сначала выдача/очистка строк, потом такт строк
    if (index >= total) {
      if (allDone()) {
        index = 0;
        clearLines();
      }
    } else if (elapsed > 1000) {
      if (lines.length < MAX) {
        elapsed = 0;
        spawn(credits.lines[index]);
        index++;
      } else if (allDone()) {
        clearLines();
      }
    }
    for (const line of lines) updateLine(line, dt);
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);

  // Esc — единственный выход (закрывает экран)
  const key = (e: KeyboardEvent) => {
    if (e.code !== "Escape") return;
    e.preventDefault();
    close();
  };
  const close = () => {
    window.removeEventListener("keydown", key);
    layer.destroy({ children: true });
    onClose();
  };
  window.addEventListener("keydown", key);
  parent.addChild(layer);
}
