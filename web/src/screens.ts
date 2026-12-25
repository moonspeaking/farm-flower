// Экраны оболочки вынесены в отдельные модули; barrel сохраняет прежние импорты "./screens".
export { gameMenu, saveLoadScreen, optionsScreen } from "./screens/menu";
export { loadScores, recordScore, highscoresScreen, type Score } from "./screens/records";
export { pauseOverlay, continueDayOverlay, aboutScreen, selectDifficultyScreen } from "./screens/misc";
export { trophyRoomScreen, trophyAwardPopup } from "./screens/trophy";
export { comicsCaption, comicsScreen } from "./screens/comics";
