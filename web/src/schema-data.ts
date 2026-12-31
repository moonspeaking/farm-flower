// Структурная проверка данных rules.json вне квестов: растения, продукты, вредители, волны, локации,
// склады, магазин, тексты, картинки и награды. Ловит опечатки до запуска игры, а не через undefined в рантайме.
import { LOCATION_KEYS } from "./location-keys";

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isPair = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every((x) => isNum(x));
const isNumArray = (v: unknown): v is number[] => Array.isArray(v) && v.every((x) => isNum(x));
const isStrArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => isStr(x));

/** Проверяет разделы данных, кроме квестов (их сверяет schema.ts). Возвращает список ошибок. */
export function validateGameData(raw: Obj): string[] {
  const errors: string[] = [];
  const fail = (path: string, message: string) => void errors.push(`${path}: ${message}`);
  const num = (path: string, v: unknown) => {
    if (!isNum(v)) fail(path, `ожидается число, получено ${JSON.stringify(v)}`);
  };
  const str = (path: string, v: unknown) => {
    if (!isStr(v)) fail(path, `ожидается строка, получено ${JSON.stringify(v)}`);
  };
  const bool = (path: string, v: unknown) => {
    if (v !== undefined && typeof v !== "boolean") fail(path, "ожидается boolean");
  };
  const pair = (path: string, v: unknown): v is [number, number] => {
    if (!isPair(v)) {
      fail(path, "ожидается пара чисел [x, y]");
      return false;
    }
    return true;
  };
  const obj = (path: string, v: unknown): v is Obj => {
    if (!isObj(v)) {
      fail(path, "ожидается объект");
      return false;
    }
    return true;
  };
  const arr = (path: string, v: unknown): v is unknown[] => {
    if (!Array.isArray(v)) {
      fail(path, "ожидается массив");
      return false;
    }
    return true;
  };
  const strArr = (path: string, v: unknown): v is string[] => {
    if (!isStrArray(v)) {
      fail(path, "ожидается массив строк");
      return false;
    }
    return true;
  };
  const numArr = (path: string, v: unknown): v is number[] => {
    if (!isNumArray(v)) {
      fail(path, "ожидается массив чисел");
      return false;
    }
    return true;
  };

  // ---------------------------------------------------------------- верхний уровень

  const requiredNums: [string, unknown][] = [
    ["day_time", raw.day_time], ["day_min", raw.day_min], ["day_max", raw.day_max], ["day_inc", raw.day_inc],
    ["wave_loop", raw.wave_loop], ["weapon_attack", raw.weapon_attack], ["strong_heart", raw.strong_heart],
    ["bouquet_price_k", raw.bouquet_price_k],
  ];
  for (const [key, value] of requiredNums) num(key, value);
  for (const key of ["seeds", "weapons", "images", "core_images", "audio"]) strArr(key, raw[key]);
  numArr("exp_levels", raw.exp_levels);
  numArr("wave_delays", raw.wave_delays);
  strArr("wave_keys", raw.wave_keys);

  const vegetations = isObj(raw.vegetations) ? raw.vegetations : {};
  const products = isObj(raw.products) ? raw.products : {};
  const bugs = isObj(raw.bugs) ? raw.bugs : {};
  const droppedItems = isObj(raw.dropped_items) ? raw.dropped_items : {};
  const vegNames = new Set(Object.keys(vegetations));

  // ---------------------------------------------------------------- растения

  for (const [name, value] of Object.entries(vegetations)) {
    const p = `vegetations.${name}`;
    if (!obj(p, value)) continue;
    for (const k of ["price_buy", "price_sell", "life", "hunger_min", "hunger_max", "min_product_delay", "max_product_delay", "upgrade"]) {
      num(`${p}.${k}`, value[k]);
    }
    if (value.exp_for_pour !== undefined) num(`${p}.exp_for_pour`, value.exp_for_pour);
    bool(`${p}.can_attack`, value.can_attack);
    pair(`${p}.image_offset`, value.image_offset);
    if (arr(`${p}.nodes`, value.nodes)) {
      value.nodes.forEach((n, i) => pair(`${p}.nodes[${i}]`, n));
    }
    if (strArr(`${p}.products`, value.products) && arr(`${p}.probabilities`, value.probabilities)) {
      numArr(`${p}.probabilities`, value.probabilities);
      if (value.products.length !== value.probabilities.length) fail(p, "длины products и probabilities не совпадают");
      value.products.forEach((prod, i) => {
        if (!(prod in products)) fail(`${p}.products[${i}]`, `неизвестный продукт ${prod}`);
      });
    }
    for (const k of ["upgrade_to_vegetation", "degrade_to_vegetation"] as const) {
      const target = value[k];
      if (target === undefined) continue;
      if (!isStr(target)) fail(`${p}.${k}`, "ожидается строка");
      else if (!vegNames.has(target)) fail(`${p}.${k}`, `неизвестное растение ${target}`);
    }
    if (value.node_products !== undefined && arr(`${p}.node_products`, value.node_products)) {
      if (Array.isArray(value.nodes) && value.node_products.length !== value.nodes.length) {
        fail(`${p}.node_products`, "длина не совпадает с nodes");
      }
      value.node_products.forEach((list, i) => {
        if (list === null || list === undefined) return;
        const lp = `${p}.node_products[${i}]`;
        if (!arr(lp, list)) return;
        list.forEach((entry, j) => {
          if (!obj(`${lp}[${j}]`, entry)) return;
          str(`${lp}[${j}].product`, entry.product);
          num(`${lp}[${j}].probability`, entry.probability);
          if (isStr(entry.product) && !(entry.product in products)) fail(`${lp}[${j}].product`, `неизвестный продукт ${entry.product}`);
        });
      });
    }
  }

  // ---------------------------------------------------------------- продукты

  for (const [name, value] of Object.entries(products)) {
    const p = `products.${name}`;
    if (!obj(p, value)) continue;
    num(`${p}.price`, value.price);
    num(`${p}.exp`, value.exp);
    pair(`${p}.offset`, value.offset);
    if (value.bonuses !== undefined && value.bonuses !== "" && value.bonuses !== "add_water") {
      fail(`${p}.bonuses`, `неизвестный бонус ${String(value.bonuses)}`);
    }
  }

  // ---------------------------------------------------------------- вредители

  for (const [name, value] of Object.entries(bugs)) {
    const p = `bugs.${name}`;
    if (!obj(p, value)) continue;
    str(`${p}.folder`, value.folder);
    for (const k of ["attack", "click_radius", "obst_radius", "life", "speed", "exp", "prize_k"]) {
      if (value[k] !== undefined) num(`${p}.${k}`, value[k]);
    }
    if (value.items !== undefined) str(`${p}.items`, value.items);
    if (value.reincorn !== undefined) {
      str(`${p}.reincorn`, value.reincorn);
      if (isStr(value.reincorn) && value.reincorn && !(value.reincorn in bugs)) fail(`${p}.reincorn`, `неизвестный вредитель ${value.reincorn}`);
    }
    if (obj(`${p}.anims`, value.anims)) {
      const anims = Object.entries(value.anims);
      if (!anims.length) fail(`${p}.anims`, "нет ни одной анимации");
      for (const [anim, def] of anims) {
        const ap = `${p}.anims.${anim}`;
        if (!obj(ap, def)) continue;
        num(`${ap}.rows`, def.rows);
        num(`${ap}.time`, def.time);
        if (typeof def.loop !== "boolean") fail(`${ap}.loop`, "ожидается boolean");
      }
      if (!("stand" in value.anims)) fail(`${p}.anims`, "нет анимации stand");
    }
  }

  // ---------------------------------------------------------------- волны

  const checkWaves = (path: string, waves: unknown, delays: unknown, keys: unknown) => {
    if (!arr(path, waves)) return;
    waves.forEach((wave, i) => {
      const wp = `${path}[${i}]`;
      if (!arr(wp, wave)) return;
      wave.forEach((group, j) => {
        const gp = `${wp}[${j}]`;
        if (!obj(gp, group)) return;
        num(`${gp}.delay`, group.delay);
        if (group.bugs !== undefined) {
          if (strArr(`${gp}.bugs`, group.bugs)) {
            for (const b of group.bugs) {
              // строка волны может содержать приставку сложности и модификаторы: имя — до «!»/«-»
              const base = b.replace(/^[^-]*-/, "").replace(/[^a-z_0-9].*$/, "");
              if (!(base in bugs)) fail(`${gp}.bugs`, `неизвестный вредитель ${b} (${base})`);
            }
          }
        }
        if (arr(`${gp}.specs`, group.specs)) {
          group.specs.forEach((spec, k) => {
            const sp = `${gp}.specs[${k}]`;
            if (!obj(sp, spec)) return;
            str(`${sp}.name`, spec.name);
            str(`${sp}.mode`, spec.mode);
            str(`${sp}.mods`, spec.mods);
            if (isStr(spec.name) && !(spec.name in bugs)) fail(`${sp}.name`, `неизвестный вредитель ${spec.name}`);
          });
        }
      });
    });
    if (Array.isArray(waves)) {
      if (!Array.isArray(delays) || delays.length !== waves.length) fail(`${path.replace(/waves$/, "wave_delays")}`, "длина не совпадает с waves");
      if (!Array.isArray(keys) || keys.length !== waves.length) fail(`${path.replace(/waves$/, "wave_keys")}`, "длина не совпадает с waves");
    }
    if (Array.isArray(delays)) numArr(path.replace(/waves$/, "wave_delays"), delays);
    if (Array.isArray(keys)) strArr(path.replace(/waves$/, "wave_keys"), keys);
  };
  checkWaves("waves", raw.waves, raw.wave_delays, raw.wave_keys);

  // ---------------------------------------------------------------- общие куски локаций

  const checkPlaces = (path: string, list: unknown) => {
    if (!arr(path, list)) return;
    list.forEach((place, i) => {
      const pp = `${path}[${i}]`;
      if (!obj(pp, place)) return;
      pair(`${pp}.position`, place.position);
      pair(`${pp}.dimensions`, place.dimensions);
      if (place.veg !== undefined && (!isStr(place.veg) || !vegNames.has(place.veg))) fail(`${pp}.veg`, `неизвестное растение ${String(place.veg)}`);
      if (place.plain !== undefined && typeof place.plain !== "boolean") fail(`${pp}.plain`, "ожидается boolean");
    });
  };
  const checkHolders = (path: string, value: unknown) => {
    if (!obj(path, value)) return;
    for (const [name, place] of Object.entries(value)) {
      const pp = `${path}.${name}`;
      if (!obj(pp, place)) continue;
      pair(`${pp}.position`, place.position);
      pair(`${pp}.dimensions`, place.dimensions);
    }
  };
  const checkStorage = (path: string, list: unknown) => {
    if (!arr(path, list)) return;
    list.forEach((level, i) => {
      const lp = `${path}[${i}]`;
      if (!obj(lp, level)) return;
      pair(`${lp}.position`, level.position);
      pair(`${lp}.dimensions`, level.dimensions);
      pair(`${lp}.obstacle`, level.obstacle);
      pair(`${lp}.image_offset`, level.image_offset);
      for (const k of ["capacity", "price", "progress_height"]) num(`${lp}.${k}`, level[k]);
      str(`${lp}.object`, level.object);
      if (level.images !== undefined) strArr(`${lp}.images`, level.images);
    });
  };
  const checkWell = (path: string, value: unknown) => {
    if (!obj(path, value)) return;
    pair(`${path}.position`, value.position);
    pair(`${path}.dimensions`, value.dimensions);
    pair(`${path}.image_offset`, value.image_offset);
    if (value.draw_priority_offset !== undefined) num(`${path}.draw_priority_offset`, value.draw_priority_offset);
    for (const k of ["delay", "fill_time", "water_capacity", "price", "pail_height"]) num(`${path}.${k}`, value[k]);
    if (value.image !== undefined) str(`${path}.image`, value.image);
    if (value.pail_images !== undefined) strArr(`${path}.pail_images`, value.pail_images);
    if (value.pail_pos !== undefined && value.pail_pos !== null) pair(`${path}.pail_pos`, value.pail_pos);
    if (obj(`${path}.pail`, value.pail)) {
      pair(`${path}.pail.position`, value.pail.position);
      pair(`${path}.pail.dimensions`, value.pail.dimensions);
    }
  };
  const checkWellSet = (path: string, value: unknown) => {
    if (!obj(path, value)) return;
    for (const [key, v] of Object.entries(value)) {
      str(`${path}.${key}`, v);
    }
  };
  const checkShopPositions = (path: string, value: unknown) => {
    if (!obj(path, value)) return;
    for (const key of ["sell_prod", "buy_water", "well"]) pair(`${path}.${key}`, value[key]);
    for (const [key, v] of Object.entries(value)) if (!["sell_prod", "buy_water", "well"].includes(key)) pair(`${path}.${key}`, v);
  };
  const checkStatues = (path: string, value: unknown) => {
    if (value === undefined) return;
    if (!obj(path, value)) return;
    for (const [kind, statue] of Object.entries(value)) {
      const sp = `${path}.${kind}`;
      if (!obj(sp, statue)) continue;
      pair(`${sp}.position`, statue.position);
      pair(`${sp}.dimensions`, statue.dimensions);
      if (!arr(`${sp}.levels`, statue.levels) || !statue.levels.length) {
        fail(`${sp}.levels`, "ожидается непустой массив уровней");
        continue;
      }
      (statue.levels as unknown[]).forEach((level, i) => {
        const lp = `${sp}.levels[${i}]`;
        if (!obj(lp, level)) return;
        num(`${lp}.price`, level.price);
        pair(`${lp}.stand`, level.stand);
        pair(`${lp}.active`, level.active);
        pair(`${lp}.offset`, level.offset);
        num(`${lp}.action_time`, level.action_time);
        if (obj(`${lp}.images`, level.images)) {
          for (const k of ["stand", "active", "action"]) str(`${lp}.images.${k}`, level.images[k]);
        }
        if (obj(`${lp}.params`, level.params)) {
          for (const [k, v] of Object.entries(level.params)) {
            if (!isStr(v) && !isNum(v)) fail(`${lp}.params.${k}`, "ожидается строка или число");
          }
        }
      });
    }
  };
  const checkBouquetRandom = (path: string, value: unknown) => {
    if (value === null || value === undefined) return;
    if (!obj(path, value)) return;
    if (strArr(`${path}.products`, value.products)) {
      value.products.forEach((prod, i) => {
        if (!(prod in products)) fail(`${path}.products[${i}]`, `неизвестный продукт ${prod}`);
      });
    }
    if (!arr(`${path}.entries`, value.entries)) return;
    value.entries.forEach((entry, i) => {
      const ep = `${path}.entries[${i}]`;
      if (!obj(ep, entry)) return;
      num(`${ep}.day`, entry.day);
      if (arr(`${ep}.sizes`, entry.sizes)) {
        numArr(`${ep}.sizes`, entry.sizes);
        if (entry.sizes.length !== 3) fail(`${ep}.sizes`, "ожидается 3 вероятности размеров");
      }
      if (obj(`${ep}.weights`, entry.weights)) {
        for (const [prod, w] of Object.entries(entry.weights)) {
          num(`${ep}.weights.${prod}`, w);
          if (!(prod in products)) fail(`${ep}.weights.${prod}`, `неизвестный продукт ${prod}`);
        }
      }
    });
  };
  const checkPrizes = (path: string, value: unknown) => {
    if (!arr(path, value)) return;
    value.forEach((entry, i) => {
      const ep = `${path}[${i}]`;
      if (!obj(ep, entry)) return;
      num(`${ep}.k`, entry.k);
      if (strArr(`${ep}.prizes`, entry.prizes)) {
        for (const name of entry.prizes) if (!(name in droppedItems)) fail(`${ep}.prizes`, `неизвестный приз ${name}`);
      }
    });
  };
  const checkAutoBouquet = (path: string, value: unknown) => {
    if (value === null || value === undefined) return;
    if (!obj(path, value)) return;
    numArr(`${path}.thresholds`, value.thresholds);
    pair(`${path}.position`, value.position);
    pair(`${path}.dimensions`, value.dimensions);
    str(`${path}.complete`, value.complete);
    if (!arr(`${path}.levels`, value.levels)) return;
    value.levels.forEach((level, i) => {
      const lp = `${path}.levels[${i}]`;
      if (!obj(lp, level)) return;
      str(`${lp}.level_image`, level.level_image);
      pair(`${lp}.level_pos`, level.level_pos);
      str(`${lp}.progress_image`, level.progress_image);
      pair(`${lp}.progress_pos`, level.progress_pos);
    });
  };
  const checkMarksObstacle = (path: string, value: unknown) => {
    if (value === undefined) return;
    if (!arr(path, value)) return;
    value.forEach((m, i) => {
      const mp = `${path}[${i}]`;
      if (!obj(mp, m)) return;
      str(`${mp}.mark`, m.mark);
      pair(`${mp}.position`, m.position);
      pair(`${mp}.dimensions`, m.dimensions);
      str(`${mp}.image`, m.image);
    });
  };
  const checkLocationWaves = (path: string, loc: Obj) => {
    checkWaves(`${path}.waves`, loc.waves, loc.wave_delays, loc.wave_keys);
  };
  const checkSeeds = (path: string, list: unknown) => {
    if (!strArr(path, list)) return;
    for (const seed of list) if (!vegNames.has(seed)) fail(path, `неизвестное растение ${seed}`);
  };

  // ---------------------------------------------------------------- локации

  if (obj("locations", raw.locations)) {
    for (const [n, value] of Object.entries(raw.locations)) {
      const p = `locations.${n}`;
      if (!obj(p, value)) continue;
      const allowed = new Set<string>(LOCATION_KEYS);
      for (const key of Object.keys(value)) if (!allowed.has(key)) fail(`${p}.${key}`, "неизвестное поле локации");
      for (const k of ["day_time", "day_min", "day_max", "day_inc", "wave_loop"]) num(`${p}.${k}`, value[k]);
      checkSeeds(`${p}.seeds`, value.seeds);
      checkPlaces(`${p}.ridges`, value.ridges);
      checkPlaces(`${p}.ridges_for_sale`, value.ridges_for_sale);
      checkPlaces(`${p}.obstacles`, value.obstacles);
      checkStorage(`${p}.water_storage`, value.water_storage);
      checkStorage(`${p}.product_storage`, value.product_storage);
      checkWell(`${p}.well`, value.well);
      checkWellSet(`${p}.well_object`, value.well_object);
      if (obj(`${p}.well_items`, value.well_items)) {
        for (const [key, w] of Object.entries(value.well_items)) checkWell(`${p}.well_items.${key}`, w);
      }
      if (obj(`${p}.prices`, value.prices)) {
        num(`${p}.prices.ridge`, value.prices.ridge);
        num(`${p}.prices.water`, value.prices.water);
      }
      checkLocationWaves(p, value);
      if (arr(`${p}.arrive_positions`, value.arrive_positions)) {
        value.arrive_positions.forEach((v, i) => pair(`${p}.arrive_positions[${i}]`, v));
        if (!value.arrive_positions.length) fail(`${p}.arrive_positions`, "пустой список точек появления");
      }
      if (arr(`${p}.bouquets`, value.bouquets)) {
        value.bouquets.forEach((bouquet, i) => {
          if (!Array.isArray(bouquet)) return fail(`${p}.bouquets[${i}]`, "ожидается массив продуктов");
          bouquet.forEach((prod) => {
            if (!isStr(prod) || !(prod in products)) fail(`${p}.bouquets[${i}]`, `неизвестный продукт ${String(prod)}`);
          });
        });
      }
      checkBouquetRandom(`${p}.bouquet_random`, value.bouquet_random);
      checkStatues(`${p}.statues`, value.statues);
      checkPrizes(`${p}.prizes_set`, value.prizes_set);
      checkAutoBouquet(`${p}.auto_bouquet`, value.auto_bouquet);
      checkMarksObstacle(`${p}.marks_obstacle`, value.marks_obstacle);
      checkHolders(`${p}.holders`, value.holders);
      checkShopPositions(`${p}.shop_positions`, value.shop_positions);
      obj(`${p}.quests`, value.quests);
    }
  }

  // ---------------------------------------------------------------- ферма и магазин

  if (obj("start", raw.start)) {
    num("start.gold", raw.start.gold);
    num("start.water", raw.start.water);
    checkSeeds("start.vegetations", raw.start.vegetations);
  }
  checkSeeds("seeds", raw.seeds);
  checkPlaces("ridges", raw.ridges);
  checkPlaces("ridges_for_sale", raw.ridges_for_sale);
  checkPlaces("obstacles", raw.obstacles);
  checkStorage("water_storage", raw.water_storage);
  checkStorage("product_storage", raw.product_storage);
  checkWell("well", raw.well);
  checkWellSet("well_object", raw.well_object);
  if (obj("well_items", raw.well_items)) for (const [key, w] of Object.entries(raw.well_items)) checkWell(`well_items.${key}`, w);
  if (obj("prices", raw.prices)) {
    num("prices.ridge", raw.prices.ridge);
    num("prices.water", raw.prices.water);
  }
  checkHolders("holders", raw.holders);
  checkShopPositions("shop_positions", raw.shop_positions);
  checkStatues("statues", raw.statues);
  checkBouquetRandom("bouquet_random", raw.bouquet_random);
  checkPrizes("prizes_set", raw.prizes_set);
  checkAutoBouquet("auto_bouquet", raw.auto_bouquet);
  checkMarksObstacle("marks_obstacle", raw.marks_obstacle);
  if (arr("arrive_positions", raw.arrive_positions)) {
    raw.arrive_positions.forEach((v, i) => pair(`arrive_positions[${i}]`, v));
    if (!raw.arrive_positions.length) fail("arrive_positions", "пустой список точек появления");
  }
  if (arr("bouquets", raw.bouquets)) {
    raw.bouquets.forEach((bouquet, i) => {
      if (!Array.isArray(bouquet)) return fail(`bouquets[${i}]`, "ожидается массив продуктов");
      bouquet.forEach((prod) => {
        if (!isStr(prod) || !(prod in products)) fail(`bouquets[${i}]`, `неизвестный продукт ${String(prod)}`);
      });
    });
  }
  // ---------------------------------------------------------------- настройки, прогресс и награды

  if (obj("tutorial_steps", raw.tutorial_steps)) {
    for (const [name, step] of Object.entries(raw.tutorial_steps)) {
      const sp = `tutorial_steps.${name}`;
      if (!obj(sp, step)) continue;
      pair(`${sp}.pos`, step.pos);
      num(`${sp}.alpha`, step.alpha);
      if (typeof step.pointer !== "boolean") fail(`${sp}.pointer`, "ожидается boolean");
      if (step.image !== null && !isStr(step.image)) fail(`${sp}.image`, "ожидается строка или null");
      pair(`${sp}.image_pos`, step.image_pos);
    }
  }
  if (obj("texts", raw.texts)) {
    str("texts.title", raw.texts.title);
    for (const [key, value] of Object.entries(raw.texts)) {
      if (key === "credits") {
        if (value !== undefined && obj("texts.credits", value)) {
          str("texts.credits.back", value.back);
          strArr("texts.credits.lines", value.lines);
        }
      } else if (isObj(value)) {
        for (const [k, v] of Object.entries(value)) if (!isStr(v)) fail(`texts.${key}.${k}`, "ожидается строка");
      } else if (typeof value !== "string") {
        fail(`texts.${key}`, "ожидается строка или объект строк");
      }
    }
  }
  if (obj("helper", raw.helper)) {
    for (const k of ["attack", "attack_period", "attack_range", "click_radius", "hunger_max", "hunger_min", "per_level_skill_prob", "radius", "speed", "start_skill_prob"]) {
      num(`helper.${k}`, raw.helper[k]);
    }
    pair("helper.icon_offset", raw.helper.icon_offset);
  }
  if (obj("progresses", raw.progresses)) {
    for (const [name, p] of Object.entries(raw.progresses)) {
      const pp = `progresses.${name}`;
      if (!obj(pp, p)) continue;
      str(`${pp}.image`, p.image);
      num(`${pp}.max`, p.max);
      pair(`${pp}.offset`, p.offset);
    }
  }
  if (obj("weather", raw.weather)) {
    for (const [name, w] of Object.entries(raw.weather)) {
      const wp = `weather.${name}`;
      if (!obj(wp, w)) continue;
      for (const k of ["bug_arrive", "hungry", "product"]) num(`${wp}.${k}`, w[k]);
    }
  }
  if (obj("difficulty", raw.difficulty)) {
    for (const [name, d] of Object.entries(raw.difficulty)) {
      const dp = `difficulty.${name}`;
      if (!obj(dp, d)) continue;
      for (const k of ["bug_life", "buy_price", "sell_price", "exp_k", "pour_count"]) num(`${dp}.${k}`, d[k]);
    }
  }
  if (arr("combo_set", raw.combo_set)) {
    raw.combo_set.forEach((c, i) => {
      const cp = `combo_set[${i}]`;
      if (!obj(cp, c)) return;
      num(`${cp}.count`, c.count);
      num(`${cp}.damage`, c.damage);
    });
  }
  if (obj("dropped_items", raw.dropped_items)) {
    for (const [name, item] of Object.entries(raw.dropped_items)) {
      const ip = `dropped_items.${name}`;
      if (!obj(ip, item)) continue;
      if (!["exp", "gold", "water"].includes(String(item.kind))) fail(`${ip}.kind`, `неизвестный вид приза ${String(item.kind)}`);
      num(`${ip}.value`, item.value);
      str(`${ip}.image`, item.image);
      if (!Array.isArray(item.color) || item.color.length !== 3 || !item.color.every(isNum)) fail(`${ip}.color`, "ожидается [r, g, b]");
      strArr(`${ip}.difficults`, item.difficults);
    }
  }
  if (obj("trophies", raw.trophies)) {
    for (const [name, t] of Object.entries(raw.trophies)) {
      const tp = `trophies.${name}`;
      if (!obj(tp, t)) continue;
      pair(`${tp}.position`, t.position);
      pair(`${tp}.dimensions`, t.dimensions);
      numArr(`${tp}.thresholds`, t.thresholds);
      num(`${tp}.images`, t.images);
    }
  }
  if (obj("global_map", raw.global_map)) {
    for (const [name, m] of Object.entries(raw.global_map)) {
      const mp = `global_map.${name}`;
      if (!obj(mp, m)) continue;
      pair(`${mp}.position`, m.position);
      pair(`${mp}.dimensions`, m.dimensions);
      str(`${mp}.image`, m.image);
    }
  }
  if (obj("marks_by_day", raw.marks_by_day)) {
    for (const [name, day] of Object.entries(raw.marks_by_day)) num(`marks_by_day.${name}`, day);
  }
  if (obj("skills", raw.skills)) {
    for (const [name, levels] of Object.entries(raw.skills)) {
      const sp = `skills.${name}`;
      if (!arr(sp, levels)) continue;
      levels.forEach((level, i) => {
        if (!obj(`${sp}[${i}]`, level)) return;
        for (const [k, v] of Object.entries(level)) num(`${sp}[${i}].${k}`, v);
      });
    }
  }
  if (obj("skill_events", raw.skill_events)) {
    for (const [name, levels] of Object.entries(raw.skill_events)) {
      const sp = `skill_events.${name}`;
      if (!arr(sp, levels)) continue;
      levels.forEach((level, i) => {
        if (!obj(`${sp}[${i}]`, level)) return;
        num(`${sp}[${i}].value`, level.value);
        for (const [k, v] of Object.entries(level)) num(`${sp}[${i}].${k}`, v);
      });
    }
  }
  if (obj("skill_limits", raw.skill_limits)) {
    for (const [k, v] of Object.entries(raw.skill_limits)) num(`skill_limits.${k}`, v);
  }
  if (obj("bouquet_sizes", raw.bouquet_sizes)) {
    for (const [size, def] of Object.entries(raw.bouquet_sizes)) {
      const sp = `bouquet_sizes.${size}`;
      if (!obj(sp, def)) continue;
      num(`${sp}.price_k`, def.price_k);
      pair(`${sp}.offset`, def.offset);
      str(`${sp}.image`, def.image);
    }
  }
  if (arr("default_scores", raw.default_scores)) {
    raw.default_scores.forEach((s, i) => {
      const sp = `default_scores[${i}]`;
      if (!obj(sp, s)) return;
      str(`${sp}.name`, s.name);
      num(`${sp}.days`, s.days);
      num(`${sp}.money`, s.money);
    });
  }
  if (obj("lazy_images", raw.lazy_images)) {
    for (const key of ["comics", "map", "scores", "trophy"]) strArr(`lazy_images.${key}`, raw.lazy_images[key]);
  }
  if (obj("location_images", raw.location_images)) {
    for (const [loc, list] of Object.entries(raw.location_images)) {
      strArr(`location_images.${loc}`, list);
    }
  }

  return errors;
}
