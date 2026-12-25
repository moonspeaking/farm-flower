// Точка входа для Node-тестов: web/test/bundle.mjs собирает её Vite в один модуль и импортирует без браузера.
export { Game } from "./src/state";
export { QuestEngine, newQuestState } from "./src/quests";
export { DayTimer, WellControl } from "./src/farm-sim";
export { validateRules } from "./src/schema";
export { locationRules } from "./src/rules";
