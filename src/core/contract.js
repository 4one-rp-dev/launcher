'use strict';
/**
 * Контракт между рендерером и main-процессом. Единственное место, где перечислены
 * каналы IPC. Preload пропускает только эти имена; браузерный предпросмотр
 * (tools/preview-*.js) подставляет мок-реализации за тем же контрактом.
 */

/** Запросы (invoke): рендерер -> main, ответ всегда { ok, data?, code?, message? } */
const CHANNELS = [
  'app:info', 'app:openExternal', 'app:openPath', 'app:copyDiagnostics', 'app:cacheInfo', 'app:clearCache', 'app:copyText',
  'win:minimize', 'win:toggleMaximize', 'win:close',
  'auth:status', 'auth:login', 'auth:cancel', 'auth:logout', 'auth:guest', 'auth:password', 'auth:mfa', 'auth:mfaCancel', 'auth:register',
  'data:bootstrap',
  'servers:select',
  'game:state', 'game:detect', 'game:browse', 'game:browseRage', 'game:setPath',
  'game:install', 'game:verify', 'game:play', 'game:cancel', 'game:uninstall', 'game:relocate',
  'prefs:get', 'prefs:set', 'prefs:reset',
  'codes:redeem', 'codes:history',
  'account:security', 'account:sessions', 'account:revokeSession', 'account:revokeOthers', 'account:history', 'account:wallet', 'account:characters',
  'account:mfaStatus', 'account:mfaSetup', 'account:mfaEnable', 'account:mfaDisable', 'account:mfaBackup', 'account:devices', 'account:setProtection',
  'settings:get', 'settings:set', 'settings:reset',
  'update:check', 'update:download', 'update:install',
];

/** События: main -> рендерер */
const EVENTS = [
  'auth:changed', 'game:state', 'update:state', 'net:state', 'deeplink', 'toast',
];

/** Коды ошибок и тексты для пользователя (русский, коротко, без воды) */
const ERRORS = {
  // вход через сайт (OAuth, Core API)
  login_failed: 'Не удалось войти. Нажмите «Войти» и повторите.',
  forbidden: 'Недостаточно прав.',
  profile_not_found: 'Для аккаунта не найден игровой профиль.',
  profile_lookup_failed: 'Не удалось загрузить профиль. Повторите позже.',
  launcher_access_denied: 'Доступ к лаунчеру не выдан. Обратитесь к администрации.',
  // вход по логину и паролю, двухфакторная защита
  invalid_credentials: 'Неверный логин или пароль.',
  // регистрация (тексты — как в игре, Accounts/Registration/Repository.cs Validate)
  invalid_login: 'Логин: латиница, цифры и «_», от 3 до 24 символов, первая — буква.',
  invalid_password: 'Пароль: от 8 до 64 символов, латиница, цифры и знаки без пробелов; нужны и буквы, и цифры.',
  invalid_email: 'Почта в формате name@mail.ru.',
  invalid_promo: 'Промокод: латиница и цифры, до 16 символов.',
  login_taken: 'Такой логин уже занят.',
  email_taken: 'На эту почту уже зарегистрирован аккаунт.',
  invalid_mfa_code: 'Неверный код. Проверьте, что время на телефоне точное, и введите новый код.',
  mfa_expired: 'Время на ввод кода вышло. Войдите заново.',
  rate_limited: 'Слишком много попыток. Подождите несколько минут и повторите.',
  invalid_client: 'Эта версия лаунчера не может войти. Обновите лаунчер.',
  mfa_already_enabled: 'Двухфакторная защита уже включена.',
  mfa_not_pending: 'Начните подключение заново: отсканируйте новый QR-код.',
  mfa_not_enabled: 'Двухфакторная защита не включена.',
  password_required: 'Введите пароль от аккаунта.',
  mfa_required: 'Введите код подтверждения из приложения.',
  // сессия
  invalid_session: 'Сессия недействительна. Войдите заново.',
  session_revoked: 'Сессия отозвана. Войдите заново.',
  session_expired: 'Сессия истекла. Войдите заново.',
  // сеть
  network_error: 'Нет связи с сервером 4ONE. Проверьте интернет.',
  timeout: 'Сервер не ответил вовремя. Повторите позже.',
  unknown: 'Что-то пошло не так. Повторите позже.',
  // промокоды (предложение, см. docs/API.md)
  promo_not_found: 'Такого кода не существует.',
  promo_expired: 'Срок действия кода истёк.',
  promo_used: 'Вы уже активировали этот код.',
  promo_limit: 'Лимит активаций кода исчерпан.',
  promo_forbidden: 'Этот код вам недоступен.',
  // игра и файлы
  gta_not_found: 'GTA V не найдена. Укажите папку с игрой.',
  gta_unsupported: 'Нужна GTA V Legacy (1.0.3889.0). Версия Enhanced не поддерживается.',
  gta_wrong_version: 'Версия GTA V не подходит. Нужна 1.0.3889.0.',
  no_write_access: 'Нет прав на запись в папку игры.',
  disk_full: 'Недостаточно места на диске.',
  hash_mismatch: 'Файл повреждён при загрузке. Повторите установку.',
  manifest_invalid: 'Список файлов клиента повреждён. Повторите позже.',
  download_failed: 'Не удалось скачать файлы. Проверьте интернет.',
  client_kit_missing: 'Не удалось получить файлы клиента 4ONE. Проверьте интернет и повторите.',
  client_install_failed: 'Не удалось установить клиент 4ONE. Повторите; если не помогает — «Проверить файлы».',
  client_corrupted: 'Файлы клиента повреждены. Нажмите «Проверить файлы» в настройках.',
  client_no_connection: 'Не удалось скачать клиент: нет связи с сервером 4ONE. Повторите позже.',
  client_signature: 'Клиент не прошёл проверку подлинности. Обновите лаунчер и повторите.',
  scripthook_failed: 'Не удалось установить игровой компонент ScriptHookV. Проверьте интернет и антивирус.',
  rage_missing: 'Клиент не найден. Выберите папку RAGE:MP или ragemp_v.exe.',
  rage_launch: 'Не удалось открыть RAGE:MP. Проверьте путь и запустите клиент вручную.',
  rage_conflict: 'В папке игры есть плагины. Проверьте их перед запуском.',
  rage_process: 'Не удалось проверить запущенные игры. Повторите попытку.',
  game_running: 'GTA V уже запущена.',
  gta_settings_missing: 'Файл настроек GTA V ещё не создан. Запустите игру один раз — он появится.',
  launch_failed: 'Не удалось запустить игру.',
  cancelled: 'Отменено.',
  server_offline: 'Сервер сейчас недоступен.',
  busy: 'Подождите, операция ещё выполняется.',
  bad_request: 'Некорректный запрос.',
};

function message(code) { return ERRORS[code] || ERRORS.unknown; }
function fail(code, extra) { return Object.assign({ ok: false, code, message: message(code) }, extra || {}); }
function ok(data) { return { ok: true, data }; }

module.exports = { CHANNELS, EVENTS, ERRORS, message, fail, ok };
