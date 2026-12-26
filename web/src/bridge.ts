// Мост к index.html и отладочным глобальным объектам (window.__loader, window.__game и т. п.).
// Одно место с типами вместо кастов `as unknown as` по всему коду.

export interface LoaderBridge {
  show(): void;
  set(progress: number): void;
  done(): void;
  fail(message: string): void;
}

type BridgeWindow = Window & { __loader?: Partial<LoaderBridge> } & Record<string, unknown>;

function bridgeWindow(): BridgeWindow {
  return window as unknown as BridgeWindow;
}

/** Экран загрузки из index.html (может отсутствовать в тестах/SSR). */
export function loaderBridge(): Partial<LoaderBridge> | undefined {
  return bridgeWindow().__loader;
}

/** Глобальный объект только в dev-сборке (для отладки из консоли и e2e-тестов). */
export function setDevGlobal(name: string, value: unknown): void {
  if (import.meta.env.DEV) bridgeWindow()[name] = value;
}

/** Значение dev-глобала (в production всегда undefined). */
export function getDevGlobal<T>(name: string): T | undefined {
  if (!import.meta.env.DEV) return undefined;
  return bridgeWindow()[name] as T | undefined;
}
