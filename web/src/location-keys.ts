// Поля, которые локация 2–5 может переопределять поверх корневых Rules (LocationRules = Pick<Rules, ...>).
// Список общий для типов (rules.ts) и структурной проверки данных (schema-data.ts).
export const LOCATION_KEYS = [
  "day_time", "day_min", "day_max", "day_inc",
  "seeds", "ridges", "ridges_for_sale", "water_storage", "product_storage",
  "well", "well_object", "well_items", "prices",
  "waves", "wave_delays", "wave_keys", "wave_loop", "arrive_positions",
  "bouquets", "bouquet_random", "statues", "prizes_set", "auto_bouquet",
  "obstacles", "marks_obstacle", "quests", "holders", "shop_positions",
] as const;

export type LocationKey = (typeof LOCATION_KEYS)[number];
