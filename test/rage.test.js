'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createRageClient, localExe, handlerExe, conflicts } = require('../src/main/client/ragemp');
const { createGame, choosePlatform, rageServer, production, lite } = require('../src/main/platforms');
const { createData } = require('../src/main/data');
const { createSettings } = require('../src/main/settings');
const { createHandlers } = require('../src/core/handlers');
const { world, signIn } = require('./world');

const exe = 'E:\\Мои игры\\Рейдж 1\\ragemp_v.exe';
const log = { info() {}, warn() {}, error() {} };
const gta = { dir: 'D:\\GTA V', source: 'manual', hasLegacy: true, versionMismatch: true };
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '4one-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  return dir;
}

function windows(overrides = {}) {
  const calls = [];
  const client = createRageClient({
    platform: 'win32', env: {}, validate: p => p === exe, version: () => '1.2.3',
    hasProtocol: async () => true,
    query: async k => k.startsWith('HKCR') ? `"${exe}" "%1"` : '',
    statfs: async () => ({ bavail: 30 * 2 ** 20, bsize: 1024 }),
    spawn: (...a) => {
      calls.push(a);
      const child = Object.assign(new EventEmitter(), { unref() {} });
      queueMicrotask(() => child.emit('spawn'));
      return child;
    },
    ...overrides,
  });
  return { calls, client };
}

test('Windows: путь из протокола с кириллицей и пробелами, только адрес ЗБТ, без shell', async () => {
  const { calls, client } = windows();
  const info = await client.locate('');
  assert.deepEqual(info, { exe, direct: true, freeGiB: 30, version: '1.2.3' });
  assert.equal(await client.launch(info), true);
  assert.deepEqual(calls[0], [exe, ['rage://v/connect?ip=212.41.15.17:22005'],
    { cwd: path.win32.dirname(exe), detached: true, stdio: 'ignore', shell: false }]);
  await client.launch(info, true);
  assert.deepEqual(calls[1][1], []);
});

test('Windows: клиент отсутствует, нет протокола, произвольные команды и UNC отклоняются', async () => {
  const { client } = windows({ hasProtocol: async () => false });
  assert.equal(await client.locate(''), null);
  for (const bad of ['ragemp_v.exe', 'C:\\cmd.exe', '\\\\server\\share\\ragemp_v.exe', 'D:\\..\\ragemp_v.exe',
    'D:\\bad:stream\\ragemp_v.exe', 'C:\\RAGE\\ragemp_v.exe" --fake']) assert.equal(localExe(bad), false);
  for (const cmd of ['cmd.exe /c "test"', `"${exe}" "%1" --foo`, `"${exe}" & calc`]) assert.equal(handlerExe(cmd), '');
  await assert.rejects(client.launch({ exe: 'C:\\cmd.exe' }));
  assert.equal(await client.locate('C:\\cmd.exe', true), null);
});

test('Windows: стандартный каталог без обработчика и недоступные данные о диске', async () => {
  const { client, calls } = windows({ hasProtocol: async () => false, validate: p => p === 'C:\\RAGEMP\\ragemp_v.exe',
    statfs: async () => { throw Error(); } });
  const info = await client.locate('');
  assert.equal(info.freeGiB, null);
  assert.equal(await client.launch(info), false);
  assert.deepEqual(calls[0][1], []);
});

test('Windows: другой обработчик, изменение пути, ошибка spawn', async () => {
  const { client, calls } = windows({ query: async () => '"D:\\Other\\ragemp_v.exe" "%1"' });
  const info = await client.locate(exe);
  assert.equal(await client.launch(info), false);
  assert.deepEqual(calls[0][1], []);
  const broken = windows({ spawn: () => { const child = new EventEmitter(); queueMicrotask(() => child.emit('error', Error())); return child; } });
  await assert.rejects(broken.client.launch(info));
});

test('Windows: tasklist отличает клиент и обе версии GTA от посторонних процессов', async () => {
  const { client } = windows({ tasklist: async () => '"RAGEMP_V.EXE","47"\r\n"GTA5_Enhanced.exe","1"' });
  assert.deepEqual(await client.processes(), { client: true, gta: 'GTA5_Enhanced.exe' });
  const clean = windows({ tasklist: async () => '"notragemp_v.exe","1"\n"GTA5.exe","5"' });
  assert.deepEqual(await clean.client.processes(), { client: false, gta: 'GTA5.exe' });
  await assert.rejects(windows({ tasklist: async () => '' }).client.processes());
});

test('Конфликты: ASI, загрузчик, моды и commandline только читаются', t => {
  const dir = temp(t);
  for (const f of ['FloVMP.asi', 'dinput8.dll', 'ScriptHookV.dll', 'custom.asi', 'commandline.txt']) fs.writeFileSync(path.join(dir, f), '-nobattleye');
  fs.mkdirSync(path.join(dir, 'FloVMP-mods'));
  assert.deepEqual(conflicts(dir), ['FloVMP.asi', 'dinput8.dll', 'ScriptHookV.dll', 'FloVMP-mods', 'commandline.txt']);
  assert.equal(fs.readdirSync(dir).length, 6);
  assert.equal(fs.readFileSync(path.join(dir, 'commandline.txt'), 'utf8'), '-nobattleye');
});

function fixture(opts = {}) {
  const x = { t: 123, proc: {}, launched: [], events: [], prefs: { playMinutes: 0, afterStart: 'minimize' } };
  const client = {
    locate: async () => ({ exe, direct: true }), conflicts: () => [],
    processes: async () => x.proc, launch: async (...args) => { x.launched.push(args); return true; },
    ...opts.client,
  };
  const settings = opts.settings || { get: () => x.prefs, set: async p => Object.assign(x.prefs, p) };
  const deps = {
    mode: 'ragemp', log, now: () => x.t, manualPoll: true, settings,
    auth: { state: () => ({ guest: true }) }, data: { selected: () => rageServer() },
    bus: { emit: (...args) => x.events.push(args) }, dialog: { confirmConflicts: async () => false },
    detect: async () => ({ best: gta, all: [gta] }),
    floServices: () => { throw Error('FloV CDN unavailable'); }, ...opts, client,
  };
  x.game = createGame(deps);
  x.ipc = createHandlers({ game: x.game, settings });
  return x;
}

test('Поиск: нет GTA V, только Enhanced, нет RAGE, рассинхрон версии FloV не блокирует Legacy', async () => {
  for (const [opts, expected] of [
    [{ detect: async () => ({ best: null, all: [] }) }, 'no-gta'],
    [{ detect: async () => ({ best: { hasLegacy: false }, all: [] }) }, 'unsupported'],
    [{ client: { locate: async () => null } }, 'no-rage'], [{}, 'ready'],
  ]) {
    const x = fixture(opts);
    await x.game.init();
    assert.equal(x.game.getState().phase, expected);
    if (expected !== 'ready') { await x.game.play(); assert.equal(x.launched.length, 0); }
  }
});

test('IPC: только системный диалог задаёт папку или файл, путь сохраняется после перезапуска', async t => {
  const dir = temp(t);
  const settings = createSettings(dir);
  const { client } = windows({ hasProtocol: async () => false, tasklist: async () => '"System","4"' });
  const x = fixture({ settings, client, dialog: { pickRage: async k => k === 'folder' ? path.win32.dirname(exe) : exe } });
  assert.equal((await x.ipc['settings:set']({ ragePath: exe })).ok, false);
  assert.equal((await x.ipc['game:browseRage'](exe)).ok, false);
  for (const k of ['file', 'folder']) assert.equal((await x.ipc['game:browseRage'](k)).data.client.exe, exe);
  await settings.set({ rageManual: true });
  settings.flush();
  const restored = createSettings(dir);
  assert.equal(restored.get().ragePath, exe);
  assert.equal(restored.get().rageManual, true);
  assert.equal((await restored.reset()).ragePath, exe);
  await new Promise(resolve => setTimeout(resolve, 180));
});

test('Уже запущены RAGE или GTA, повторный экземпляр не создаётся', async () => {
  for (const [proc, phase] of [[{ client: true }, 'client-open'], [{ gta: 'GTA5.exe' }, 'ingame']]) {
    const x = fixture();
    x.proc = proc;
    await x.game.init();
    await x.game.play();
    assert.equal(x.launched.length, 0);
    assert.equal(x.game.getState().phase, phase);
  }
});

test('ЗБТ: двойной клик, долгая загрузка, GTA, выход и повторное подключение', async () => {
  const x = fixture();
  const [a, b] = await Promise.all([x.game.play(), x.game.play()]);
  assert.equal(a.data.phase, 'connecting');
  assert.equal(b.code, 'busy');
  assert.equal((await x.game.play()).code, 'busy');
  x.proc.client = true; x.t += 7200000;
  await x.game.refresh();
  assert.equal(x.game.getState().phase, 'client-open');
  assert.equal(x.game.getState().progress, undefined);
  x.proc.gta = 'GTA5.exe';
  await x.game.refresh();
  assert.equal(x.game.getState().phase, 'ingame');
  x.proc = {}; x.t += 60000;
  await x.game.refresh();
  assert.equal(x.game.getState().phase, 'ready');
  assert.equal(x.prefs.playMinutes, 1);
  assert.equal(x.events.filter(e => e[0] === 'minimize-window').length, 1);
  await x.game.play();
  assert.equal(x.launched.length, 2);
});

test('Закрытие клиента до входа и быстрое завершение после запуска не блокируют кнопку', async () => {
  const x = fixture();
  await x.game.play();
  await x.game.refresh(); x.t += 16000;
  await x.game.refresh();
  assert.equal(x.game.getState().error.code, 'rage_launch');
  await x.game.play();
  assert.equal(x.launched[1][1], true);
  x.proc.client = true; x.t += 16000;
  await x.game.refresh();
  x.proc = {}; await x.game.refresh(); x.t += 16000;
  await x.game.refresh();
  assert.equal(x.game.getState().phase, 'ready');
});

test('Ошибки запуска, проверки процессов и отмена при конфликте', async () => {
  const error = async () => { throw Error('secret'); };
  for (const [client, code] of [[{ launch: error }, 'rage_launch'], [{ processes: error }, 'rage_process']]) {
    const x = fixture({ client });
    const result = await x.game.play();
    assert.equal(result.code, code);
    assert.ok(!JSON.stringify(x.game.getState()).includes('secret'));
  }
  const x = fixture({ client: { conflicts: () => ['FloVMP.asi'] } });
  await x.game.play();
  assert.equal(x.launched.length, 0);
});

test('Каталог RAGE: недоступность API, старый VDS и localhost, никакого tcpPing, CDN и установщика', async () => {
  const calls = [];
  const old = { servers: ['127.0.0.1:22005', '188.130.132.47:7788'].map(address => ({ address, id: 'main', status: 'offline' })),
    news: [], client: { kitUrl: 'https://invalid.test' } };
  for (const response of [{ ok: false, code: 'network_error' }, { ok: true, data: old }]) {
    const data = createData({ mode: 'ragemp', now: () => lite.expiresAt - 1000, auth: { onFatal() {} }, log, settings: { get: () => ({ selectedServerId: 'main' }) },
      backend: { bootstrap: async () => response }, fetch: async u => calls.push(u), tcpPing: async u => calls.push(u) });
    const result = await data.bootstrap();
    assert.deepEqual(result.data.servers, [rageServer(), rageServer(null, lite.expiresAt - 1000, lite)]);
    assert.equal(data.selected().address, '212.41.15.17:22005');
    assert.equal(data.selected().resourcePort, 22006);
    assert.equal(data.clientInfo(), null);
    assert.equal((await data.selectServer('main')).ok, false);
    const x = fixture({ data });
    assert.ok((await x.game.play()).ok);
    for (const action of ['install', 'uninstall', 'relocate']) assert.equal((await x.game[action]()).code, 'bad_request');
    assert.deepEqual(calls, []);
  }
});

test('Lite: выбор через IPC, запуск, ручной режим и завершение теста без перехода на основной', async () => {
  let time = lite.expiresAt - 60000;
  const now = () => time;
  const data = createData({ mode: 'ragemp', now, log,
    backend: { bootstrap: async () => ({ ok: true, data: { servers: [], news: [], flags: {
      rageStatus: { address: production.address, observedAt: time, status: 'offline' },
    } } }) } });
  const select = createHandlers({ data })['servers:select'];
  assert.equal((await data.bootstrap()).data.selectedServerId, production.id);
  assert.equal((await select('127.0.0.1:22015')).ok, false);
  assert.ok((await select(lite.id)).ok);
  assert.equal((await data.bootstrap(true)).data.selectedServerId, lite.id);
  assert.equal(data.selected().status, 'unknown');
  assert.equal(data.selected().resourcePort, 22016);
  const { calls, client } = windows({ now });
  const x = fixture({ data, now, client: { launch: client.launch } });
  assert.ok((await x.game.play()).ok);
  assert.deepEqual(calls[0][1], ['rage://v/connect?ip=212.41.15.17:22015']);
  const info = await client.locate('');
  await client.launch(info, true, lite.id);
  assert.deepEqual(calls[1][1], []);
  await assert.rejects(client.launch(info, false, 'other'));
  time = lite.expiresAt;
  assert.equal(data.selected().status, 'offline');
  assert.equal((await fixture({ data, now }).game.play()).code, 'server_offline');
  await assert.rejects(client.launch(info, false, lite.id));
  assert.equal(calls.length, 2);
  assert.ok((await select(production.id)).ok);
  assert.deepEqual((await data.bootstrap()).data.servers.map(s => s.id), [production.id]);
  assert.equal((await select(lite.id)).ok, false);
});

test('RAGE не запускается при подмене адреса или смене сервера во время проверки', async () => {
  let srv = rageServer(null, 123, lite);
  const data = { selected: () => srv };
  const x = fixture({ data, client: { processes: async () => { srv = rageServer(); return {}; } } });
  assert.equal((await x.game.play()).code, 'server_offline');
  assert.equal(x.launched.length, 0);
  srv = { ...srv, address: '127.0.0.1:22005' };
  assert.equal((await fixture({ data }).game.play()).code, 'server_offline');
});

test('Статус ЗБТ: свежесть, адрес, очередь, неизвестный статус и ограничения входа', async () => {
  const sample = { address: production.address, observedAt: Date.now(), status: 'online', online: 12, max: 50, queue: 1 };
  assert.equal(rageServer(sample).online, 12);
  assert.equal(rageServer(sample).queue, 1);
  assert.equal(rageServer({ ...sample, online: 99 }).online, null);
  assert.equal(rageServer({ ...sample, address: 'localhost:1234' }).status, 'unknown');
  assert.equal(rageServer(sample, sample.observedAt + 91000).status, 'unknown');
  for (const status of ['offline', 'maintenance']) {
    const x = fixture({ data: { selected: () => rageServer({ ...sample, status }) } });
    assert.equal((await x.game.play()).code, 'server_offline');
    assert.equal(x.launched.length, 0);
  }
});

test('OAuth с Core API, ограничения профиля и отсутствие токенов в запуске', async () => {
  const w = world();
  const x = fixture({ auth: w.auth });
  assert.equal((await x.game.play()).code, 'invalid_session');
  await signIn(w, 'marcus', 'Secret-1');
  assert.ok((await x.game.play()).ok);
  assert.deepEqual(x.launched[0][0], { exe, direct: true, installed: true });
  for (const profile of [{ launcherAccess: false }, { accountStatus: 'banned' }, { accountStatus: 'pending' }]) {
    w.auth.setProfile(profile);
    assert.equal((await x.game.play()).code, 'launcher_access_denied');
  }
});

test('Переключение на FloV только конфигурацией или явно разрешённым флагом', async () => {
  const bootstrap = async () => ({ ok: true, data: { flags: { gamePlatform: 'flovmp' } } });
  assert.equal(await choosePlatform(undefined, bootstrap), 'ragemp');
  assert.equal(await choosePlatform('backend', bootstrap), 'flovmp');
  assert.equal(await choosePlatform('backend', async () => { throw Error(); }), 'ragemp');
  const calls = [];
  const x = fixture({ mode: await choosePlatform('flovmp'), detect: async () => ({ best: { ...gta, versionMismatch: false }, all: [] }),
    floServices: () => ({ platform: { installedExe: async () => 'FloVMP.exe', status: async () => ({ installed: true }),
      connect: async (...args) => calls.push(args) } }),
    data: { selected: () => ({ address: 'dev.test:7788' }) },
    runner: { isRunning: async () => false, waitAppear: async () => true, waitExit: () => new Promise(() => {}) } });
  await x.game.init();
  assert.ok((await x.game.play()).ok);
  assert.equal(calls[0][1], 'dev.test:7788');
  assert.equal(x.launched.length, 0);
});

test('Кнопка RAGE не блокируется из-за отсутствия старого статуса или CDN', async () => {
  const { phaseView } = await import('../src/renderer/js/gamephase.js');
  for (const phase of ['ready', 'error', 'launching', 'connecting', 'client-open', 'no-rage', 'ingame']) {
    const v = phaseView({ phase, platform: 'ragemp', error: { message: 'error' } }, rageServer(), false);
    assert.equal(v.pct, null);
    assert.equal(v.disabled, ['launching', 'connecting', 'client-open', 'ingame'].includes(phase));
  }
});

test('Адрес API ЗБТ не наследуется от старого VDS или локальной разработки', () => {
  const { coreEndpoint } = require('../src/main/platforms');
  const legacy = 'https://188-130-132-47.sslip.io';
  for (const url of ['', 'http://localhost:8787', 'https://127.0.0.1', 'https://188.130.132.47', legacy, 'http://core.test', 'https://user:password@core.test']) {
    assert.equal(coreEndpoint('ragemp', url, legacy), '');
  }
  assert.equal(coreEndpoint('ragemp', 'https://core.test/', legacy), 'https://core.test');
  assert.equal(coreEndpoint('flovmp', '', legacy), legacy);
});

test('GTA V Enhanced в Steam и ручной выбор Legacy, без требования версии FloV', async () => {
  const { detectGta } = require('../src/main/gta/detect');
  const o = {
    platform: 'win32', rage: true,
    exec: async (_, args) => args.includes('SteamPath') ? 'SteamPath REG_SZ D:\\Steam' : '',
    exists: file => file.endsWith('Enhanced' + path.sep + 'GTA5_Enhanced.exe') || file === path.join('E:\\GTA', 'GTA5.exe'),
    readFile: () => '', readdir: () => [], version: () => '1.0.1.0',
  };
  assert.equal((await detectGta(o)).best.enhancedOnly, true);
  const manual = (await detectGta({ ...o, manualPath: 'E:\\GTA' })).best;
  assert.equal(manual.source, 'manual');
  assert.equal(manual.versionMismatch, false);
  assert.equal((await detectGta({ ...o, rage: false, manualPath: 'E:\\GTA' })).best.versionMismatch, true);
});

test('RAGE: при смене сервера между выводом карточки и кликом не запускается другой сервер', async () => {
  const x = fixture();
  const r = await x.ipc['game:play'](lite.id);
  assert.equal(r.code, 'server_offline');
  assert.equal(x.launched.length, 0);
  assert.equal((await x.ipc['game:play'](production.id)).ok, true);
});

test('RAGE: нельзя менять адрес во время запуска процесса', async () => {
  let finish;
  const x = fixture({ client: { launch: () => new Promise(resolve => { finish = resolve; }) } });
  let selected = production.id;
  const ipc = createHandlers({ game: x.game, data: { selectServer: id => { selected = id; return { ok: true }; } } });
  const play = x.game.play();
  await new Promise(setImmediate);
  assert.equal(x.game.getState().phase, 'launching');
  const r = await ipc['servers:select'](lite.id);
  finish(true);
  await play;
  assert.equal(r.code, 'busy');
  assert.equal(selected, production.id);
});

test('RAGE: отказ tasklist во время подключения не сбрасывает ожидание запуска', async () => {
  let error = false;
  const x = fixture({ client: { processes: async () => {
    if (error) throw Error('tasklist');
    return {};
  } } });
  await x.game.play();
  error = true;
  assert.equal((await x.game.refresh()).code, 'rage_process');
  error = false;
  await x.game.refresh();
  x.t += 16000;
  await x.game.refresh();
  assert.equal(x.game.getState().error?.code, 'rage_launch');
  await x.game.play();
  assert.equal(x.launched[1][1], true);
});
