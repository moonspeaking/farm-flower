import { build } from "vite";
import { fileURLToPath } from "node:url";

/** Собирает TS-модуль из web/src через Vite и импортирует его в Node — тесты домена без браузера. */
export async function importTs(relPath) {
  const bundle = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      lib: { entry: fileURLToPath(new URL(relPath, import.meta.url)), formats: ["es"] },
      write: false,
      minify: false,
    },
  });
  const code = bundle[0].output[0].code;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
}
