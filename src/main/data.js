'use strict';
const { fail, ok } = require('../core/contract');
const { production, lite, canPlayCbt, rageTarget, rageServer } = require('./platforms');
const config = require('./config');

/** Адрес host:port -> { host, port } */
function splitAddr(a) { const m = /^([^:\s]+):(\d{1,5})$/.exec(String(a || '')); return m ? { host: m[1], port: Number(m[2]) } : null; }

/**
 * Живой статус игрового сервера: онлайн и максимум — из /info платформы (порт +20), пинг — время ответа.
 * Если /info молчит, пробуем вход (порт +10): открыт — сервер жив, но без счётчика; закрыт — «недоступен».
 */
async function probeServer(server, deps) {
  const a = splitAddr(server.address); if (!a) return server;
  const G = config.game; const doFetch = deps.fetch || globalThis.fetch;
  const t0 = Date.now();
  try {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 3500);
    const r = await doFetch(`http://${a.host}:${a.port + G.infoPortOffset}/info`, { signal: ctl.signal, headers: { Accept: 'application/json' } }).finally(() => clearTimeout(timer));
    if (r.ok) {
      const j = await r.json();
      const live = { ping: Date.now() - t0, live: true };
      if (Number.isFinite(j.players)) live.online = j.players;
      if (Number.isFinite(j.maxPlayers) && j.maxPlayers > 0) live.max = j.maxPlayers;
      if (server.status !== 'maintenance') live.status = 'online';
      return Object.assign({}, server, live);
    }
  } catch (_) { /* нет ответа — проверим вход */ }
  const ping = deps.tcpPing ? await deps.tcpPing(`${a.host}:${a.port + G.gatePortOffset}`, 3000) : null;
  if (ping != null) return Object.assign({}, server, { ping, live: true, status: server.status === 'maintenance' ? 'maintenance' : 'online' });
  return Object.assign({}, server, { ping: null, live: true, online: 0, status: server.status === 'maintenance' ? 'maintenance' : 'offline' });
}

/** Серверы, новости, клиент: bootstrap с кэшем и запасным вариантом, если сети нет */
function createData(deps) {
  const { backend, auth, settings, log } = deps;
  const rage = (deps.mode || config.platform) !== 'flovmp';
  let cache = null; let at = 0; let live = {}; // live — последний опрос серверов по id
  // Временный выбор действует до закрытия лаунчера, настройки FloV остаются отдельно.
  let rageSelection = production.id;
  if (rage) deps.bus?.on('auth:changed', state => {
    if (!canPlayCbt(state)) rageSelection = production.id;
  });
  const clock = deps.now || Date.now;
  const TTL = 60 * 1000;

  async function probeAll(servers) {
    if (rage) return;
    const probe = deps.probe || probeServer;
    const res = await Promise.all(servers.map((s) => probe(s, deps).catch(() => s)));
    live = {}; for (const s of res) live[s.id] = s;
  }

  function listServers(d) {
    if (rage) {
      const now = clock();
      const list = [rageServer(d.flags?.rageStatus, now)];
      if (!canPlayCbt(auth?.state?.())) rageSelection = production.id;
      else if (rageSelection === lite.id || rageTarget(lite.id, now)) {
        // При истечении срока показываем выбранный ЗБТ отключённым, чтобы не запустить другой сервер.
        list.push(rageServer(d.flags?.rageStatus, now, lite));
      }
      return list;
    }
    const base = d.servers && d.servers.length ? d.servers : [Object.assign({ status: 'offline', online: 0, version: '', description: '' }, config.game.fallbackServer)];
    return base.map((s) => (live[s.id] ? Object.assign({}, s, pick(live[s.id])) : s));
  }

  function view(d, stale) {
    const servers = listServers(d);
    let sel = rage ? rageSelection : settings.get().selectedServerId;
    if (!servers.find((s) => s.id === sel)) sel = servers[0].id;
    const flags = d.flags || {};
    if (deps.onLinks) deps.onLinks(flags.links);
    return {
      servers, news: d.news || [], client: rage ? null : d.client || null, flags, links: deps.linkKeys ? Object.keys(deps.linkKeys()) : null,
      notice: d.notice || null, selectedServerId: sel, fetchedAt: at, stale: !!stale,
    };
  }

  return {
    async bootstrap(force) {
      if (!force && cache && Date.now() - at < TTL) return ok(view(cache, false));
      const r = await backend.bootstrap();
      if (!r.ok) {
        auth.onFatal(r.code);
        await probeAll((cache && cache.servers && cache.servers.length) ? cache.servers : [config.game.fallbackServer]);
        if (cache) return ok(view(cache, true));
        return ok(view({}, true)); // Core API недоступен: сервер по умолчанию с живым статусом, играть можно
      }
      cache = r.data; at = Date.now();
      await probeAll(r.data.servers || []);
      if (!rage && r.data.profile) auth.setProfile(r.data.profile);
      log.info('data', `bootstrap: серверов ${r.data.servers.length}, новостей ${r.data.news.length}`);
      return ok(view(cache, false));
    },
    async selectServer(id) {
      if (rage) {
        if (!rageTarget(id, clock())) return fail('bad_request');
        if (id === lite.id && !canPlayCbt(auth?.state?.())) return fail('launcher_access_denied');
        rageSelection = id;
      } else await settings.set({ selectedServerId: id });
      return ok({ selectedServerId: id });
    },
    selected() {
      const v = view(cache || {}, false);
      return v.servers.find((s) => s.id === v.selectedServerId) || null;
    },
    clientInfo() { return !rage && cache && cache.client || null; },
  };
}

const pick = (s) => ({ status: s.status, online: s.online, max: s.max, ping: s.ping, live: s.live });

function createCodes(deps) {
  const { backend, auth, log } = deps;
  return {
    async redeem(code) {
      if (!auth.token()) return fail('invalid_session');
      const r = await backend.redeemCode(code);
      if (!r.ok) { auth.onFatal(r.code); return r; }
      log.info('codes', 'код активирован');
      return ok(r.data);
    },
    async history() {
      if (!auth.token()) return fail('invalid_session');
      const r = await backend.codesHistory();
      if (!r.ok) auth.onFatal(r.code);
      return r;
    },
  };
}

/** Раздел «Аккаунт»: сессии, история входов, кошелёк, персонажи — всё из Core API. */
function createAccount(deps) {
  const { backend, auth } = deps;
  const EMPTY = { security: { emailVerified: false, twoFactor: false, passwordSet: false, links: [] }, wallet: { balance: 0, items: [] } };
  async function op(name, extra, fallback) {
    if (!auth.token()) return fail('invalid_session');
    const r = await backend.account(name, extra);
    if (!r.ok) { auth.onFatal(r.code); return r; }
    return ok(r.data == null ? fallback : (Array.isArray(fallback) && !Array.isArray(r.data) ? (r.data.items || fallback) : r.data));
  }
  return {
    security: () => op('security', null, EMPTY.security),
    sessions: () => op('sessions', null, []),
    revokeSession: (id) => op('revoke', { id }, {}),
    revokeOthers: () => op('revokeOthers', null, {}),
    history: () => op('history', null, []),
    wallet: () => op('wallet', null, EMPTY.wallet),
    characters: () => op('characters', null, []),
    mfaStatus: () => op('mfaStatus', null, { enabled: false, pending: false, backupLeft: 0 }),
    /** Подключение: секрет и ссылка otpauth; QR рисуем здесь (картинка data:, без сети). */
    async mfaSetup() {
      const r = await op('mfaSetup', null, null);
      if (!r.ok || !r.data || !r.data.otpauth) return r.ok ? fail('unknown') : r;
      let qr = '';
      try { qr = await require('qrcode').toDataURL(r.data.otpauth, { margin: 1, width: 240, errorCorrectionLevel: 'M', color: { dark: '#100e12', light: '#ffffff' } }); } catch (_) { /* покажем ключ текстом */ }
      return ok({ secret: r.data.secret, otpauth: r.data.otpauth, qr });
    },
    mfaEnable: (code) => op('mfaEnable', { code }, {}),
    mfaDisable: (code) => op('mfaDisable', { code }, {}),
    mfaBackup: (code) => op('mfaBackup', { code }, {}),
    devices: () => op('devices', null, []),
    setProtection: (enabled, password, code) => op('protection', { enabled, password, code }, {}),
  };
}

module.exports = { createData, createCodes, createAccount, probeServer, splitAddr };
