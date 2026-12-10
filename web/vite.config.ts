import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import rules from "./public/data/rules.json" with { type: "json" };

const initialImages = new Set([
  ...rules.core_images,
  ...rules.location_images["1"],
  ...rules.lazy_images.map,
  ...rules.lazy_images.scores,
  ...rules.lazy_images.trophy,
  "comics", "comics_clean", "water_paper",
].map((name) => `img/${name}.webp`));

// base: "./" — пути относительные, сборка работает и в подпапке GitHub Pages
export default defineConfig({
  base: "./",
  server: { host: true, port: 5173 },
  build: { target: "es2022", assetsInlineLimit: 0 },
  plugins: [
    VitePWA({
      registerType: "autoUpdate",
      manifest: false, // свой public/manifest.webmanifest
      workbox: {
        // Установка ждёт только первую локацию. После активации остальное скачивает location-cache.js.
        globPatterns: ["**/*.{js,css,html,webp,png,json,ogg,mp3,wav,webmanifest,cur,ico}"],
        globIgnores: ["location-cache.js"],
        importScripts: ["location-cache.js"],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        manifestTransforms: [async (entries) => {
          const isDeferred = (url: string) => url.startsWith("img/") && !initialImages.has(url);
          const revisions = entries.filter(({ url }) => isDeferred(url)).map(({ url, revision }) => `${url}:${revision}`).sort();
          const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(revisions.join("\n")));
          const version = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
          // Изменение отложенных картинок тоже должно запустить обновление service worker.
          return { manifest: entries.filter(({ url }) => !isDeferred(url)).map((entry) =>
            entry.url === "data/rules.json" ? { ...entry, revision: `${entry.revision}-${version}` } : entry,
          ) };
        }],
        runtimeCaching: [{
          urlPattern: ({ sameOrigin, url }) => sameOrigin && /\/img\/[^/]+\.webp$/.test(url.pathname),
          handler: "CacheFirst",
          options: {
            cacheName: "iris-flower-location-images",
            fetchOptions: { cache: "reload" },
            cacheableResponse: { statuses: [200] },
          },
        }],
      },
    }),
  ],
});
