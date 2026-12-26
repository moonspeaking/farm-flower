/** 2D-контекст холста с понятной ошибкой вместо non-null assertion (в браузере он всегда есть, в Node — нет). */
export function context2d(cv: HTMLCanvasElement, options?: CanvasRenderingContext2DSettings): CanvasRenderingContext2D {
  const g = cv.getContext("2d", options);
  if (!g) throw new Error("Canvas 2D контекст недоступен");
  return g;
}
