// Меню игры, слоты сохранений и окно опций.
import { Container, Graphics, Rectangle } from "pixi.js";
import { audio } from "../audio";
import { newGame, slotInfo, type GameContext } from "../game-context";
import type { Game, Difficulty } from "../state";
import { fmt, type Rules } from "../rules";
import { SAVE_SLOTS } from "../profiles";
import { COLOR, dialog, H, image, pop, textButton, toast, W } from "../ui";
import { shade } from "./common";
import { aboutScreen } from "./misc";

/**
 * Меню игры (game_menu): фон game_menu 417×497 по центру экрана, кнопки стиля normal в рамках 210×34, текст по центру:
 * back (97; 131), options (95; 168), save (101; 208), load (100; 250), quest (159; 290) 88×24, exit (96; 329).
 */
export function gameMenu(parent: Container, rules: Rules, actions: {
  options(): void;
  exit(): void;
  closed(): void;
  /** «Сохранить»/«Загрузить» — экран слотов открывает и держит вызывающий, меню остаётся под ним. */
  save(): void;
  load(): void;
  /** «Задания» — журнал квестов (quest 159; 290). */
  quests(): void;
}) {
  const layer = new Container();
  const t = rules.texts.game_menu;
  let alive = true;
  const dispose = () => {
    if (!alive) return;
    alive = false;
    layer.destroy({ children: true });
  };
  /** «Вернуться», щелчок мимо меню или Esc: меню закрыто, игра продолжается. */
  const close = () => {
    if (!alive) return;
    dispose();
    actions.closed();
  };
  layer.addChild(shade(close));
  const box = new Container();
  box.position.set(Math.round((W - 417) / 2), Math.round((H - 497) / 2));
  box.addChild(image("game_menu_bg"));
  const item = (text: string, x: number, y: number, fn: () => void) => {
    const b = textButton(text, fn, "normal", 200);
    b.position.set(x + 105, y + 17);
    box.addChild(b);
  };
  item(t.game_menu_back ?? "Вернуться", 97, 131, close);
  item(t.game_menu_options ?? "Опции", 95, 168, () => {
    dispose();
    actions.options();
  });
  item(t.game_menu_save ?? "Сохранить", 101, 208, () => actions.save());
  item(t.game_menu_load ?? "Загрузить", 100, 250, () => actions.load());
  // quest (159; 290) 88×24 — узкая кнопка «Задания»; close() снимает меню (closeMenu = null), журнал откроет вызывающий
  const quest = textButton(t.game_menu_quest ?? "Задания", () => {
    close();
    actions.quests();
  }, "normal", 88);
  quest.position.set(159 + 44, 290 + 12);
  box.addChild(quest);
  item(t.game_menu_exit ?? "Выйти", 96, 329, () => {
    dispose();
    actions.exit();
  });
  layer.addChild(box);
  parent.addChild(layer);
  return close;
}

/**
 * Экран слотов сохранений (save_game / load_game): 5 ручных слотов 274×50 на (69; 109/160/216/266/315) в save_game,
 * в load_game сверху ещё автосохранение (69; 94, rows 34) и слоты на (69; 128/175/220/265/309). Фон — game_menu
 * 417×497 по центру, заголовок (79; 58) 250 по центру, «Вернуться» (73; 397) 274×34. Строка занятого слота —
 * «%difficult%, День %game_day%» (save_slot.sb) и время (save_slot.text), пустой — «---» (empty_text).
 */
export function saveLoadScreen(
  parent: Container,
  rules: Rules,
  mode: "save" | "load",
  actions: { exportFile?(): string; pick(slot: number | null): boolean; close(): void; /** Спрашивать «текущая игра будет потеряна» (load из меню игры). */ confirm?: boolean },
  ctx: GameContext,
): () => void {
  const t = rules.texts;
  const ss = t.save_slot ?? {};
  const ls = t.load_slot ?? {};
  let imported: Game | null = null;
  const layer = new Container();
  let alive = true;
  const dispose = () => {
    if (!alive) return;
    alive = false;
    layer.destroy({ children: true });
    actions.close();
  };
  layer.addChild(shade(dispose));
  const box = new Container();
  box.position.set(Math.round((W - 417) / 2), Math.round((H - 497) / 2));
  layer.addChild(box);
  box.addChild(image("game_menu_bg"));
  const title = pop(
    mode === "save" ? ss.title || "Сохранить" : ls.title || "Загрузить",
    "stat_control_fonts_menu_normal", COLOR.white, { align: "center" },
  );
  title.position.set(...(mode === "save" ? [78 + 125, 61] : [79 + 125, 58]));
  box.addChild(title);

  const diffName = (d: Difficulty) => (d === "hardcore" ? t.buttons_menu.hardcore || "Сложный" : t.buttons_menu.casual || "Легкий");
  const when = (at: number) => {
    const d = new Date(at);
    const p = (n: number) => String(n).padStart(2, "0");
    return { save_day: p(d.getDate()), save_month: p(d.getMonth() + 1), save_year: d.getFullYear(), save_hour: p(d.getHours()), save_min: p(d.getMinutes()) };
  };

  const rows = new Container();
  box.addChild(rows);
  const render = () => {
    rows.removeChildren().forEach((c) => c.destroy({ children: true }));
    const slots: (number | null)[] = mode === "load" && !imported ? [null, ...Array.from({ length: SAVE_SLOTS }, (_, i) => i + 1)] : Array.from({ length: SAVE_SLOTS }, (_, i) => i + 1);
    const ys = mode === "load" && !imported ? [94, 128, 175, 220, 265, 309] : [109, 160, 216, 266, 315];
    const hs = mode === "load" && !imported ? [34, 45, 45, 45, 45, 45] : [45, 45, 45, 45, 45];
    let any = false;
    slots.forEach((slot, i) => {
      const info = slotInfo(ctx, slot);
      if (info) any = true;
      const row = new Container();
      row.position.set(69, ys[i]);
      // подпись слота: «сложность, день» (sb) и время (text) чёрным TC4_16_en; пустой слот — «---»; автосейв — его подпись
      const name = slot === null
        ? ls.autosave || "Автосохранение"
        : info ? fmt(ss.sb, { difficult: diffName(info.difficulty), game_day: info.day }) : ss.empty_text || "---";
      const line = pop(name, "TC4_16_en", COLOR.black, { align: "center" });
      line.anchor.set(0.5, 0);
      line.position.set(137, slot === null ? 4 : 6);
      row.addChild(line);
      if (info?.at) {
        const date = pop(fmt(ss.text, when(info.at)), "TC4_16_en", COLOR.black, { align: "center" });
        date.anchor.set(0.5, 0);
        date.position.set(137, slot === null ? 18 : 23);
        row.addChild(date);
      }
      // клик: в save_game — записать (занятый слот — подтверждение), в load_game — загрузить только занятый
      const hit = new Graphics().rect(0, 0, 274, hs[i]).fill({ color: 0xffffff, alpha: 0.001 });
      hit.eventMode = imported || mode === "save" || info ? "static" : "none";
      if (imported || mode === "save" || info) hit.cursor = "pointer";
      hit.on("pointertap", (e) => {
        e.stopPropagation();
        void pick(slot);
      });
      row.addChild(hit);
      rows.addChild(row);
    });
    if (mode === "load" && !imported && !any) {
      // no_slots_text (300; 226): «Нет игр для загрузки» — по центру доски (в XML прижата к правому краю)
      const empty = pop(ls.no_slots || "Нет игр для загрузки", "TC4_16_en", COLOR.black, { align: "center" });
      empty.anchor.set(0.5, 0.5);
      empty.position.set(208, 240);
      rows.addChild(empty);
    }
  };
  render();
  // «Назад» (73; 397) 274×34 — «Вернуться»
  const back = textButton(t.game_menu.game_menu_back || "Вернуться", dispose, "normal", 256);
  back.position.set(73 + 137, 397 + 17);
  box.addChild(back);

  const error = (body: string) => dialog(layer, {
    body,
    buttons: [{ text: t.buttons.ok || "OK", value: "ok" }],
  });
  const fileButton = textButton(mode === "save" ? "Скачать файл" : "Из файла", () => {
    if (mode === "save") {
      const exportFile = actions.exportFile;
      if (!exportFile) return;
      try {
        const data = exportFile();
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([data], { type: "application/json" }));
        link.download = `farm-flower-day-${JSON.parse(data).day}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      } catch {
        void error("Не удалось скачать сохранение.");
      }
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const game = newGame(rules, ctx);
        if (!game.load(null, await file.text())) throw new Error();
        if (!alive) return;
        imported = game;
        title.text = "Выберите слот";
        render();
      } catch {
        if (alive) await error("Не удалось прочитать файл сохранения.");
      }
    };
    input.click();
  }, "normal", 250);
  fileButton.position.set(210, 377);
  box.addChild(fileButton);

  const pick = async (slot: number | null) => {
    if (mode === "save" || imported) {
      if (slotInfo(ctx, slot)) {
        const ok = await dialog(layer, { body: ss.confirm || "Перезаписать?", buttons: [{ text: t.buttons.yes || "Да", value: "ok" }, { text: t.buttons.no || "Нет", value: "no" }] });
        if (ok !== "ok") return;
      }
      if (!alive) return;
      if (!(imported ? imported.save(imported.savedPlants, slot) : actions.pick(slot))) {
        await error("Не удалось сохранить игру. Проверьте, доступно ли хранилище браузера.");
        return;
      }
      if (imported) {
        imported = null;
        title.text = ls.title || "Загрузить";
      }
      render();
      toast(box, ss.successfully_saved || "Игра успешно сохранена.", 208, 355);
      return;
    }
    if (actions.confirm) {
      const ok = await dialog(layer, { body: ls.confirm || "Ваша текущая игра будет потеряна. Продолжить?", buttons: [{ text: t.buttons.yes || "Да", value: "ok" }, { text: t.buttons.no || "Нет", value: "no" }] });
      if (ok !== "ok") return;
    }
    if (!alive) return;
    if (actions.pick(slot)) dispose();
    else await error("Не удалось загрузить сохранение. Выберите другой слот.");
  };

  parent.addChild(layer);
  return dispose;
}

/** Окно опций 346×450: громкость музыки и звуков, полный экран, особые курсоры, предупреждения. */
export function optionsScreen(parent: Container, rules: Rules, onClose: () => void) {
  const layer = new Container();
  const t = rules.texts.options;
  const cur = { ...audio.options };
  const done = () => {
    layer.destroy({ children: true });
    onClose();
  };
  layer.addChild(shade());
  // «Цветок Стихий»: окно options 346×450 по центру; фон (417×497) игра растягивает до размеров окна — тогда пазы на досках
  // ложатся ровно под ползунки из XML
  const box = new Container();
  box.position.set(Math.round((W - 346) / 2), Math.round((H - 450) / 2));
  const bg = image("options_bg");
  bg.width = 346;
  bg.height = 450;
  box.addChild(bg);
  // заголовок и подписи громкости — stat_control_fonts_menu_normal по центру рамки 346: title (2; 53), music (1; 124), sound (4; 201)
  const caption = (text: string, x: number, y: number) => {
    const l = pop(text, "stat_control_fonts_menu_normal", COLOR.white, { align: "center" });
    l.position.set(x + 173, y);
    box.addChild(l);
  };
  caption(t.title ?? "Опции", 2, 53);
  caption(t.music ?? "Музыка", 1, 124);
  caption(t.sound ?? "Звуки", 4, 201);

  // ползунок music_slider_x/y/width/height: (108; 98) 140×24 и (108; 168); дорожка нарисована на фоне, бегунок thumb 28×26
  const slider = (x0: number, y: number, value: number, set: (v: number) => void) => {
    const span = 140 - 28;
    const area = new Graphics().rect(x0, y, 140, 24).fill({ color: 0xffffff, alpha: 0.001 });
    const thumb = image("options_thumb");
    thumb.position.set(x0 + span * value, y - 1);
    thumb.eventMode = "static";
    thumb.cursor = "pointer";
    let drag = false;
    const move = (gx: number) => {
      const p = box.toLocal({ x: gx, y: 0 });
      const v = Math.max(0, Math.min(1, (p.x - 14 - x0) / span));
      thumb.x = x0 + span * v;
      set(v);
    };
    thumb.on("pointerdown", () => (drag = true));
    layer.eventMode = "static";
    layer.hitArea = new Rectangle(0, 0, W, H);
    layer.on("globalpointermove", (e) => drag && move(e.global.x));
    layer.on("pointerup", () => (drag = false));
    layer.on("pointerupoutside", () => (drag = false));
    area.eventMode = "static";
    area.on("pointerdown", (e) => move(e.global.x));
    box.addChild(area, thumb);
  };
  slider(108, 98, cur.music, (v) => {
    cur.music = v;
    audio.setOptions({ ...cur });
  });
  slider(108, 168, cur.sound, (v) => {
    cur.sound = v;
    audio.setOptions({ ...cur });
    audio.play("flower_get");
  });

  // Подписи и флажки располагаются на деревянной панели под регулятором звука.
  const check = (text: string, tx: number, ty: number, cx: number, cy: number, get: () => boolean, set: (v: boolean) => void) => {
    const l = pop(text, "stat_control_fonts_1", COLOR.white, { wrap: 160 });
    l.position.set(tx, ty);
    box.addChild(l);
    const on = image("options_check");
    const off = image("options_check_off");
    for (const s of [on, off]) s.position.set(cx, cy);
    box.addChild(off, on);
    const sync = () => {
      on.visible = get();
      off.visible = !get();
    };
    off.eventMode = on.eventMode = "static";
    off.cursor = on.cursor = "pointer";
    for (const s of [on, off]) s.on("pointertap", () => (set(!get()), sync()));
    sync();
    return { sync, hide: () => (l.visible = on.visible = off.visible = false) };
  };
  // полный экран: у Safari до 16.4 только префиксный WebKit-API, на iPhone его нет вовсе (install.ts)
  type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void };
  const fsElement = () => document.fullscreenElement ?? (document as FsDoc).webkitFullscreenElement ?? null;
  const enterFs = () => {
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
    if (el.requestFullscreen) return el.requestFullscreen();
    if (el.webkitRequestFullscreen) return Promise.resolve(el.webkitRequestFullscreen());
    return Promise.reject(new TypeError("fullscreen unsupported"));
  };
  const exitFs = () => {
    if (document.exitFullscreen) return document.exitFullscreen();
    const d = document as FsDoc;
    if (d.webkitExitFullscreen) return Promise.resolve(d.webkitExitFullscreen());
    return Promise.reject(new TypeError("fullscreen unsupported"));
  };
  const canFs =
    typeof document.documentElement.requestFullscreen === "function" ||
    typeof (document.documentElement as HTMLElement & { webkitRequestFullscreen?: unknown }).webkitRequestFullscreen === "function";
  const fsCheck = check(t.fullscreen ?? "На весь экран", 102, 243, 247, 240, () => !!fsElement(), (v) => {
    // браузер может отказать (нет жеста пользователя, встроенный просмотр) — тогда галочка просто не встанет
    void (v ? enterFs() : exitFs()).catch(() => undefined);
    fsCheck.sync();
  });
  // полный экран включается не мгновенно (и клавишей F тоже) — флажок обновляется, когда режим действительно сменился
  const syncFs = () => fsCheck.sync();
  document.addEventListener("fullscreenchange", syncFs);
  document.addEventListener("webkitfullscreenchange", syncFs);
  layer.once("destroyed", () => {
    document.removeEventListener("fullscreenchange", syncFs);
    document.removeEventListener("webkitfullscreenchange", syncFs);
  });
  if (!canFs) fsCheck.hide(); // полного экрана у устройства нет — строка прячется
  check("Широкий экран", 101, 262, 247, 260, () => cur.wide, (v) => {
    cur.wide = v;
    audio.setOptions({ ...cur });
  });
  check("Блестки", 101, 281, 247, 279, () => cur.sparkles, (v) => {
    cur.sparkles = v;
    audio.setOptions({ ...cur });
  });
  check(t.game_warnings ?? "Предупреждения", 97, 300, 245, 298, () => cur.warnings, (v) => {
    cur.warnings = v;
    audio.setOptions({ ...cur });
  });
  check("Итоги дня", 97, 319, 245, 317, () => cur.dayStats, (v) => {
    cur.dayStats = v;
    audio.setOptions({ ...cur });
  });

  // ok (37; 370) 146×34, текст по центру; на месте credits (192; 357) 96×44 — «Об игре»
  const ok = textButton(rules.texts.buttons.ok ?? "OK", done);
  ok.position.set(37 + 73, 370 + 17);
  const about = textButton("Об игре", () => void aboutScreen(parent, rules), "normal", 96);
  about.position.set(192 + 48, 357 + 22);
  box.addChild(ok, about);
  layer.addChild(box);
  parent.addChild(layer);
}

// ---------------------------------------------------------------- рекорды

