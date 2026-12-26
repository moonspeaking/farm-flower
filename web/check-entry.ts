// Точка входа для Node-тестов: web/test/bundle.mjs собирает её Vite в один модуль и импортирует без браузера.
export { Game } from "./src/state";
export { MemoryStore } from "./src/storage";
export { appGameContext, clearSave, fixedGameContext, fromSave, hasManualSave, hasSave, newGame, slotInfo } from "./src/game-context";
export { decodeSave, encodeSave } from "./src/save-codec";
export { QuestEngine, newQuestState } from "./src/quests";
export { ActionCombo, DayTimer, WellControl, bonusTier, comboDamage, dayWarning, rollDayWeather, ECONOM_POUR_LEFT, ECONOM_POUR_MULT } from "./src/farm-sim";
export { BugArriver, newArriverState, parseBugSpec, bugForDifficulty } from "./src/bug-arriver";
export { wellDef, wellImage, wellOffer, wellName } from "./src/well";
export { validateRules } from "./src/schema";
export { locationRules } from "./src/rules";
