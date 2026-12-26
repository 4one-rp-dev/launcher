// Тексты, которые рисует сам Electron (трей, системные диалоги). Остальное переводит рендерер (renderer/js/i18n-en.js).
const EN = {
  'Укажите путь к RAGE:MP': 'Locate RAGE:MP',
  'Возможен конфликт с модами': 'Possible mod conflict',
  'Закройте игру, сохраните копию модов и временно перенесите плагины из папки GTA V. Проверьте параметры запуска и восстановите файлы через магазин. Лаунчер ничего не удаляет.': 'Close the game, back up your mods and temporarily move plugins out of GTA V. Review launch options and verify game files in your store. The launcher will not delete anything.',
  'Отмена': 'Cancel', 'Открыть папку': 'Open folder', 'Всё равно продолжить': 'Continue anyway',
  'Открыть лаунчер': 'Open launcher', 'Выход': 'Quit', 'Папка с GTA V': 'GTA V folder', 'Новость 4ONE RP': '4ONE RP news', 'Сервер снова доступен — можно заходить': 'The server is back online — you can join' };
const mt = (lang, key) => (lang === 'en' && EN[key]) || key;
module.exports = { mt, EN };
