'use strict';

// Каталог ЗБТ фиксирован в сборке. Сеть может сообщать статус, но не адрес или параметры запуска.
const production = Object.freeze({
  id: 'rage-cbt', platform: 'ragemp', name: '4ONE RP', tag: 'С DLC',
  address: '212.41.15.17:22005', resourcePort: 22006,
});

const lite = Object.freeze({
  id: 'rage-lite', platform: 'ragemp', name: '4ONE ЗБТ', tag: 'Интерьеры',
  address: '212.41.15.17:22015', resourcePort: 22016,
  expiresAt: Date.parse('2026-12-29T17:23:18Z'), // fourone-lite-end.timer
});

// Только подтверждённый профиль /v1/me. Временная игровая смена F3 прав лаунчера не даёт.
function canPlayCbt(session) {
  const profile = session?.profile;
  const level = profile?.roleInfo?.alvl;
  return session?.authed === true && !session.guest && !session.offline && !session.pending && !session.mfa &&
    profile?.launcherAccess !== false && !['banned', 'pending'].includes(profile?.accountStatus) &&
    Number.isSafeInteger(level) && level > 0 && level <= 8;
}

function rageTarget(id, now = Date.now()) {
  if (id === production.id) return production;
  if (id === lite.id && now < lite.expiresAt) return lite;
  return null;
}

// Не отправляем профиль и пароль на старый сервер из переменной, оставшейся после разработки.
function coreEndpoint(mode, configured, legacyUrl) {
  const dev = mode === 'flovmp';
  if (!configured) return dev ? legacyUrl : '';
  try {
    const u = new URL(configured);
    const host = u.hostname.replace(/\.$/, '');
    const local = /^(localhost|127\..+|0\.0\.0\.0|\[::1\])$/.test(host);
    if (u.username || u.password || u.search || u.hash || u.pathname !== '/') return '';
    if (!dev && (local || host === new URL(legacyUrl).hostname || host === '188.130.132.47')) return '';
    if (u.protocol !== 'https:' && !(dev && local && u.protocol === 'http:')) return '';
    return u.origin;
  } catch (_) { return ''; }
}

async function choosePlatform(mode, bootstrap) {
  if (mode === 'flovmp') return 'flovmp';
  if (mode === 'backend') {
    try {
      const r = await bootstrap();
      if (r.ok && r.data?.flags?.gamePlatform === 'flovmp') return 'flovmp';
    } catch (_) { /* Если Core API недоступен, остаёмся на ЗБТ. */ }
  }
  return 'ragemp';
}

function rageServer(sample, now = Date.now(), target = production) {
  const s = { ...target, status: 'unknown', ping: null, online: null, max: null, queue: null };
  if (!rageTarget(target.id, now)) return { ...s, status: 'offline' };
  if (!sample || sample.address !== s.address || !Number.isFinite(sample.observedAt) ||
      Math.abs(now - sample.observedAt) > 90000 || !['online', 'offline', 'maintenance'].includes(sample.status)) return s;
  s.status = sample.status;
  const count = (n) => Number.isSafeInteger(n) && n >= 0;
  if (s.status === 'online') {
    if (count(sample.online) && count(sample.max) && sample.max && sample.online <= sample.max) {
      s.online = sample.online;
      s.max = sample.max;
    }
    if (count(sample.queue)) s.queue = sample.queue;
  }
  return s;
}

function createGame(deps) {
  if (deps.mode === 'ragemp') {
    const { createRageGame } = require('./rage-game');
    return createRageGame({ ...deps, client: deps.client || require('./client/ragemp').createRageClient() });
  }
  if (deps.mode !== 'flovmp') throw new Error('Invalid platform');
  return require('./game').createGame({ ...deps, ...deps.floServices() });
}

module.exports = { canPlayCbt, coreEndpoint, production, lite, rageTarget, choosePlatform, rageServer, createGame };
