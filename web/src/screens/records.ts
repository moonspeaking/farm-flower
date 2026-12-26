// Таблица рекордов.
import { Container } from "pixi.js";
import type { Difficulty } from "../state";
import { rgb } from "../popfont";
import type { Rules } from "../rules";
import { loadScores, type Score, scoreDifficulty } from "../scores";
import { COLOR, image, loadImages, pop, textButton, unloadImages } from "../ui";

export { loadScores, recordScore, type Score } from "../scores";

export async function highscoresScreen(parent: Container, rules: Rules, onClose: () => void) {
  await loadImages(["highscores_bg"]);
  const layer = new Container();
  const t = rules.texts.headers;
  layer.addChild(image("highscores_bg"));
  // «Цветок Стихий», highscores: заголовок (47; 158) 800 по центру шрифтом stat_control_fonts_menu_normal;
  // шапки колонок stat_control_fonts_1 по центру рамок: игрок (256; 197) 200, дни (464; 195) 50, деньги (520; 194) 75;
  // строки шрифтом stat_control_1 цвета 180;180;180 (текущий игрок — 255;0;0), первая в first_line_pos (270; 217), шаг 16
  const caption = pop(t.highscore_header ?? "Рекорды", "stat_control_fonts_menu_normal", COLOR.white, { align: "center" });
  caption.position.set(47 + 400, 158);
  layer.addChild(caption);
  const head = (text: string, x: number, y: number) => {
    const l = pop(text, "stat_control_fonts_1", COLOR.white, { align: "center" });
    l.position.set(x, y);
    layer.addChild(l);
  };
  head(t.highscore_player_header ?? "Игрок", 256 + 100, 197);
  head(t.highscore_day_header ?? "Дни", 464 + 25, 195);
  head(t.highscore_money_header ?? "Деньги", 520 + 37.5, 194);
  // таблицы раздельные по сложности (highscores_difficult): стрелки prev (271; 414) и next (524; 410) переключают, между ними — название
  let view: Difficulty = "casual";
  const rows = new Container();
  const name = pop("", "stat_control_fonts_1", COLOR.white, { align: "center" });
  name.position.set(400, 414);
  layer.addChild(rows, name);
  const draw = () => {
    rows.removeChildren().forEach((c) => c.destroy({ children: true }));
    const mine = loadScores(rules).filter((s) => scoreDifficulty(s) === view);
    // у сложности без своих записей — стандартная таблица
    const table: Score[] = mine.length ? mine : rules.default_scores.map((s) => ({ ...s }));
    name.text = rules.texts.buttons_menu?.[view] ?? view;
    table.slice(0, 10).forEach((s, i) => {
      const y = 217 + i * 16;
      const color = s.current ? rgb(255, 0, 0) : rgb(180, 180, 180);
      const place = (text: string, x: number, align: "left" | "center" = "left") => {
        const l = pop(text, "stat_control_fonts_2", color, { align, scale: 0.7 });
        l.position.set(x, y);
        rows.addChild(l);
      };
      place(s.name, 270);
      place(String(s.days), 464 + 25, "center");
      place(String(s.money), 520 + 37.5, "center");
    });
  };
  const flip = () => {
    view = view === "casual" ? "hardcore" : "casual";
    draw();
  };
  const prev = textButton("<", flip);
  prev.position.set(271 + 12, 414 + 12);
  const next = textButton(">", flip);
  next.position.set(524 + 12, 410 + 12);
  layer.addChild(prev, next);
  draw();
  // ok (233; 451) 410×34
  const ok = textButton(rules.texts.buttons.ok ?? "OK", () => {
    layer.destroy({ children: true });
    onClose();
    void unloadImages(["highscores_bg"]);
  });
  ok.position.set(233 + 205, 451 + 17);
  layer.addChild(ok);
  parent.addChild(layer);
}

// ---------------------------------------------------------------- пауза

