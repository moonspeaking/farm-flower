// Пауза, конец дня, «Об игре» и выбор сложности.
import { Container } from "pixi.js";
import { version } from "../../package.json";
import { audio } from "../audio";
import type { Difficulty } from "../state";
import type { Rules } from "../rules";
import { COLOR, dialog, H, image, pop, roundButton, textButton, W } from "../ui";
import { shade } from "./common";

export function pauseOverlay(parent: Container, rules: Rules) {
  const layer = new Container();
  layer.addChild(shade());
  // pause_screen 503×215 по центру, текст (250; 95) — по центру окна, шириной до 380
  const back = image("pause_bg");
  back.position.set(Math.round((W - 503) / 2), Math.round((H - 215) / 2));
  layer.addChild(back);
  const text = pop((rules.texts.pause.text ?? "Пауза").replace(/\\n/g, "\n"), "stat_control_fonts_1", COLOR.white, { align: "center", wrap: 380 });
  text.anchor.set(0.5, 0.5);
  text.position.set(back.x + 250, back.y + 95);
  layer.addChild(text);
  parent.addChild(layer);
  return layer;
}

/**
 * continue_day_screen (Esc): день стоит, поле затемнено, по центру круглая кнопка «Закончить День» (позиция 347; 197, 206 × 198);
 * щелчок мимо неё возвращает в игру.
 */
export function continueDayOverlay(parent: Container, rules: Rules, actions: { resume(): void; endDay(): void }) {
  const layer = new Container();
  layer.addChild(shade(actions.resume));
  const end = roundButton(rules.texts.buttons.cancel_day ?? "Закончить День", actions.endDay, 4);
  end.position.set(347 + 103, 197 + 99);
  layer.addChild(end);
  parent.addChild(layer);
  return layer;
}

// ---------------------------------------------------------------- об игре

const buildNumber = import.meta.env.VITE_BUILD_NUMBER;
const gameVersion = buildNumber ? `${version}+${buildNumber}` : `${version} (локальная сборка)`;

/** Страницы свитка «Об игре»: как играть, что откуда открывается, управление, авторство. Без кавычек-ёлочек и тире — их нет в растровых шрифтах. */
const ABOUT_PAGES: { title: string; body: string }[] = [
  {
    title: "Как играть",
    body:
      "Выращивайте цветы, продавайте их и развивайте ферму. Перед днем купите растение на грядке и воду, потом нажмите Начать День.\n" +
      "День на ферме короткий: пока он идет, растения хотят пить, а на них созревают цветы.\n" +
      "Когда около растения появляются капли, его надо полить, иначе оно засохнет. Чем быстрее вы полили или собрали цветок, тем больше опыта. " +
      "Собранные цветы продавайте в цветочном магазине по одному или букетами.",
  },
  {
    title: "Вредители и помощники",
    body:
      "Вредители ползут к растениям и едят их. Нажимайте на вредителя, пока он не исчезнет. " +
      "С опытом открываются умения: торговля, садоводство и борьба с вредителями.\nДракончик Робин поливает растения, собирает цветы и бьет вредителей, его умения тоже растут.\n" +
      "Новое открывается по дням: бочка с 5 дня, ящик с 6, другие растения с 7, грядки с 10, колодец с 12.",
  },
  {
    title: "Управление",
    body:
      "Мышь или касание: основное действие. Esc: меню. Пробел: пауза. F: полный экран. Клик по экрану загрузки ускоряет ее.\n" +
      "В Опциях можно выключить блестки у счетчиков, включить итоги дня, настроить звук и курсоры. " +
      "Игра сохраняется сама. Прогресс хранится в браузере на этом устройстве, поэтому не очищайте данные сайта.",
  },
  {
    title: "Об игре",
    body:
      `Версия игры ${gameVersion}\n\n` +
      "Ферма Айрис (Magic Farm) для браузера. Это личный порт: картинки и анимации взяты из оригинальной игры.\n" +
      "Автор порта: moonspeaking\ngithub.com/moonspeaking/farm-flower",
  },
];

/** Свиток «Об игре» в стиле игры: листается кнопками «Назад» и «Далее»; щелчок мимо закрывает. */
export async function aboutScreen(parent: Container, rules: Rules) {
  let page = 0;
  for (;;) {
    const last = page === ABOUT_PAGES.length - 1;
    const buttons = [
      ...(page > 0 ? [{ text: rules.texts.buttons.back ?? "Назад", value: "prev" }] : []),
      { text: last ? (rules.texts.buttons.tutorial_baloon_close ?? "Закрыть") : "Далее", value: last ? "cancel" : "next" },
    ];
    const r = await dialog(parent, { title: `${ABOUT_PAGES[page].title} (${page + 1}/${ABOUT_PAGES.length})`, body: ABOUT_PAGES[page].body, bodyAlign: "left", buttons, width: 660, titleY: 102, bodyY: 134 }); // 550 px под текст: «…борьба с вредителями.» (535 px) влезает в строку
    if (r === "next") page += 1;
    else if (r === "prev") page -= 1;
    else return;
  }
}

// ---------------------------------------------------------------- комната трофеев


/**
 * select_difficult_screen: свиток dialog_roll, заголовок (80; 97) 650 по центру, «Легкий» (70; 154) и «Сложный» (70; 185) —
 * кнопки 650×34 по центру, ниже флажок «Включить Туториал» (флажок (85; 225) 28×24, надпись (114; 225)).
 * Флажок — тот же переключатель подсказок, что «Предупреждения» в опциях. Щелчок мимо свитка — отмена (null).
 */
export function selectDifficultyScreen(parent: Container, rules: Rules): Promise<Difficulty | null> {
  return new Promise((resolve) => {
    const layer = new Container();
    const finish = (v: Difficulty | null) => {
      layer.destroy({ children: true });
      resolve(v);
    };
    layer.addChild(shade(() => finish(null)));
    const box = new Container();
    box.position.set(Math.round((W - 798) / 2), Math.round((H - 531) / 2));
    box.addChild(image("dialog"));
    const t = rules.texts;
    const title = pop(t.headers.difficult ?? "Выберите уровень сложности", "Dialog2", COLOR.black, { align: "center", wrap: 650 });
    title.position.set(80 + 325, 97);
    box.addChild(title);
    const item = (key: Difficulty, fallback: string, y: number) => {
      const b = textButton(t.buttons_menu?.[key] ?? fallback, () => finish(key));
      b.position.set(70 + 325, y + 17);
      box.addChild(b);
    };
    item("casual", "Легкий", 154);
    item("hardcore", "Сложный", 185);
    const label = pop(t.headers.enable_tutorial_check_box ?? "Включить Туториал", "Dialog", COLOR.black);
    // надпись выравнивается по центру видимого кружка флажка (в картинке 28×24 он занимает y 9–24, центр 16,5)
    label.position.set(114, Math.round(225 + 16.5 - label.textHeight / 2));
    const toggle = () => {
      audio.setOptions({ ...audio.options, warnings: !audio.options.warnings });
      sync();
    };
    label.eventMode = "static";
    label.cursor = "pointer";
    label.on("pointertap", toggle);
    const on = image("options_check");
    const off = image("options_check_off");
    for (const s of [on, off]) {
      s.position.set(85, 225);
      s.eventMode = "static";
      s.cursor = "pointer";
      s.on("pointertap", toggle);
    }
    const sync = () => {
      on.visible = audio.options.warnings;
      off.visible = !audio.options.warnings;
    };
    sync();
    box.addChild(label, off, on);
    layer.addChild(box);
    parent.addChild(layer);
  });
}

// ---------------------------------------------------------------- комиксы между локациями и концовки

