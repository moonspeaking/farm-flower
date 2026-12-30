// Вписывание экрана 800×600 в окно и DOM-подсказки (поворот телефона, клавиша F, полноэкранный режим).
import type { Application, Container } from "pixi.js";
import { audio } from "./audio";
import { setTextAspect } from "./popfont";
import { createSharpenFilter } from "./sharpen";
import { H, W } from "./ui";

/** Масштаб сцены: «широкий экран» растягивает на всё окно, иначе 4:3 по центру. */
export function createViewport(app: Application, world: Container, isMainMenu: () => boolean) {
  // текстуры игры 800×600 при растяжении на широкий/Retina-экран размываются билинейной фильтрацией;
  // лёгкое повышение резкости финального кадра возвращает чёткость (на 1:1 и при уменьшении не нужно)
  const sharpen = createSharpenFilter(1.25);
  let sharpenOn = false;
  const setSharpen = (on: boolean, scale: number) => {
    if (on) sharpen.resources.sharpenUniforms.uniforms.uAmount = Math.min(1.5, 0.95 + 0.25 * (scale - 1));
    if (on === sharpenOn) return;
    sharpenOn = on;
    app.stage.filters = on ? [sharpen] : [];
  };
  const fit = () => {
    const { width, height } = app.screen;
    const k = Math.min(width / W, height / H);
    if (audio.options.wide && (!isMainMenu() || width >= height)) {
      // «Широкий экран»: на всё окно, масштаб по осям свой (как оригинал на весь экран)
      const kx = width / W, ky = height / H;
      world.scale.set(kx, ky);
      setTextAspect(ky / kx);
      const scale = Math.max(kx, ky) * devicePixelRatio;
      setSharpen(scale > 1.08, scale);
      world.position.set(0, 0);
      return;
    }
    world.scale.set(k);
    setTextAspect(1);
    const scale = k * devicePixelRatio;
    setSharpen(scale > 1.08, scale);
    world.position.set((width - W * k) / 2, (height - H * k) / 2);
  };
  fit();
  app.renderer.on("resize", fit);
  window.addEventListener("iris-layout", fit);
  return { fit };
}

/** DOM-подсказки поверх канвы: повернуть телефон, F — полный экран, автовход в полный экран при первом действии. */
export function setupPageHints() {
  // в портретной ориентации экран 4:3 вписывается по ширине и всё мелко — просим повернуть телефон (можно закрыть)
  const rotate = document.getElementById("rotate");
  const checkRotate = () => {
    let closed = false;
    try {
      closed = sessionStorage.getItem("rotate-closed") === "1";
    } catch {
      // без хранилища подсказка просто покажется снова
    }
    if (rotate) rotate.style.display = !closed && innerWidth < innerHeight * 0.8 && innerWidth < 700 ? "block" : "none";
  };
  document.getElementById("rotate-close")?.addEventListener("click", () => {
    try {
      sessionStorage.setItem("rotate-closed", "1");
    } catch {
      // нечего запоминать
    }
    checkRotate();
  });
  window.addEventListener("resize", checkRotate);
  checkRotate();
  // на компьютере напоминаем про клавишу F (весь экран) — как на телефоне про поворот; пропадает после входа в полноэкранный режим или по крестику
  const fshint = document.getElementById("fshint");
  const checkFs = () => {
    let closed = false;
    try {
      closed = sessionStorage.getItem("fshint-closed") === "1";
    } catch {
      // без хранилища подсказка просто покажется снова
    }
    const desktop = innerWidth >= 700 && matchMedia("(pointer: fine)").matches && !matchMedia("(display-mode: fullscreen)").matches;
    if (fshint) fshint.style.display = !closed && desktop && !document.fullscreenElement ? "block" : "none";
  };
  document.getElementById("fshint-close")?.addEventListener("click", () => {
    try {
      sessionStorage.setItem("fshint-closed", "1");
    } catch {
      // нечего запоминать
    }
    checkFs();
  });
  document.addEventListener("fullscreenchange", checkFs);
  window.addEventListener("resize", checkFs);
  checkFs();
  // браузер не даёт включить полный экран без действия игрока, поэтому входим в него при первом касании/клике/клавише (один раз за запуск:
  // если игрок вышел сам, больше не принуждаем); свёрнутый PWA и так без рамки браузера
  if (document.documentElement.requestFullscreen && !matchMedia("(display-mode: fullscreen)").matches) {
    const enter = (e: Event) => {
      if (e instanceof KeyboardEvent && (e.code === "Escape" || e.code === "KeyF")) return;
      for (const ev of ["pointerup", "keydown"]) window.removeEventListener(ev, enter, true);
      if (!document.fullscreenElement) void document.documentElement.requestFullscreen().catch(() => undefined);
    };
    for (const ev of ["pointerup", "keydown"]) window.addEventListener(ev, enter, true);
  }
}
