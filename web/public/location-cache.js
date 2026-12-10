// Имя совпадает с runtimeCaching в vite.config.ts.
const locationImageCache = "iris-flower-location-images";
const scope = self.registration.scope;
let download;

self.addEventListener("activate", (event) => {
  // У файлов изображений стабильные имена. После обновления старые версии не используются.
  event.waitUntil(caches.delete(locationImageCache));
});

self.addEventListener("message", (event) => {
  if (event.data?.type !== "CACHE_REMAINING_LOCATIONS") return;
  download ??= downloadLocations().catch(() => {
    // Уже записанные картинки останутся в кэше. При возврате сети можно продолжить.
    download = undefined;
  });
  event.waitUntil(download);
});

async function downloadLocations() {
  const rulesResponse = await caches.match(new URL("data/rules.json", scope), { ignoreSearch: true });
  const rules = await rulesResponse.json();
  const cache = await caches.open(locationImageCache);
  const planned = new Set([...rules.core_images, ...rules.location_images["1"], "comics", "comics_clean"]);
  const downloadGroup = async (group) => {
    const names = group.filter((name) => {
      if (planned.has(name)) return false;
      planned.add(name);
      return true;
    });
    for (let i = 0; i < names.length; i += 4) {
      await Promise.all(names.slice(i, i + 4).map(async (name) => {
        const url = new URL(`img/${name}.webp`, scope);
        if (!(await cache.match(url))) await cache.add(new Request(url, { cache: "reload", priority: "low" }));
      }));
    }
  };

  for (const [location, names] of Object.entries(rules.location_images)) {
    if (location === "1") continue;
    const comic = `comics_${location}`;
    await downloadGroup(rules.lazy_images.comics.includes(comic) ? [...names, comic] : names);
  }
  await downloadGroup(rules.lazy_images.comics);
}
