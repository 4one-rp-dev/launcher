'use strict';
const { win32: win } = require('path');
const { ok, fail } = require('../core/contract');
const { detectGta, inspectDir } = require('./gta/detect');
const { EXE } = require('./client/ragemp');
const { rageTarget, lite, canPlayCbt } = require('./platforms');

// Общий с game.js интерфейс IPC, без зависимости от установщика и статуса FloV.
function createRageGame(deps) {
  const { client, auth, data, settings, bus, dialog, runner, log } = deps;
  const now = deps.now || Date.now;
  const state = { platform: 'ragemp', phase: 'init', client: {}, gta: null, found: [], running: false, error: null, conflicts: [] };
  let busy = false;
  let timer;
  let launchedAt = null;
  let interruptedPhase = null;
  let startedAt = null;
  let missingSince = null;
  let owned = false;
  let retryManual = false;

  const getState = () => structuredClone(state);
  function publish(phase, error = null) {
    state.phase = phase;
    state.error = error;
    state.running = phase === 'ingame';
    bus.emit('game:state', getState());
    return error || ok(getState());
  }
  async function guard(fn) {
    if (busy) return fail('busy');
    busy = true;
    try { return await fn(); }
    catch (_) {
      log.warn('rage', 'Ошибка проверки клиента');
      if (['launching', 'connecting', 'client-open'].includes(state.phase)) interruptedPhase = state.phase;
      return publish('error', fail('rage_process'));
    } finally { busy = false; }
  }

  async function scan(info) {
    const manualPath = settings.get().gamePath;
    const d = await (deps.detect || detectGta)({ manualPath, rage: true });
    // Выбранная вручную Legacy важнее порога версии для FloV.
    state.gta = d.all.find(x => x.source === 'manual' && x.hasLegacy) || d.best;
    state.found = d.all.map(x => ({ ...x, supported: x.hasLegacy }));
    state.conflicts = state.gta ? client.conflicts(state.gta.dir) : [];
    info = info || await client.locate(settings.get().ragePath);
    state.client = info ? { ...info, installed: true } : { installed: false };
    if (info && settings.get().ragePath !== info.exe) await settings.set({ ragePath: info.exe });
  }

  function idle() {
    if (!state.gta) return publish('no-gta');
    if (!state.gta.hasLegacy) return publish('unsupported');
    return publish(state.client.installed ? 'ready' : 'no-rage');
  }

  // Таймер относится только к появлению процесса. Загрузка пакетов может длиться часами.
  function watch() {
    if (timer || deps.manualPoll) return;
    timer = setTimeout(async () => {
      timer = null;
      if (busy) return watch();
      const result = await guard(poll);
      if (result.code === 'rage_process') watch();
    }, 2500);
    timer.unref();
  }

  async function poll(snapshot) {
    const proc = snapshot || await client.processes();
    if (interruptedPhase) {
      const previous = interruptedPhase;
      interruptedPhase = null;
      if (!proc.gta) publish(previous);
    }
    if (proc.gta) {
      missingSince = null;
      if (startedAt === null) {
        startedAt = now();
        publish('ingame');
        if (owned) {
          const s = settings.get();
          if (s.gamePriority && s.gamePriority !== 'normal') runner.setPriority(proc.gta, s.gamePriority).catch(() => {});
          const action = { minimize: 'minimize-window', close: 'quit-after-start', tray: 'minimize-to-tray' }[s.afterStart];
          if (action) bus.emit(action, {});
        }
      } else if (!state.running) publish('ingame');
      watch();
      return ok(getState());
    }
    if (startedAt !== null) {
      if (owned) {
        const minutes = Math.round((now() - startedAt) / 60000);
        await settings.set({ playMinutes: settings.get().playMinutes + minutes });
      }
      bus.emit('game:exited', {});
      startedAt = null;
      launchedAt = null;
      owned = false;
    }
    if (proc.client) {
      missingSince = null;
      const phase = launchedAt !== null && now() - launchedAt < 12000 && state.phase === 'connecting' ? 'connecting' : 'client-open';
      if (phase !== state.phase) publish(phase);
      watch();
      return ok(getState());
    }
    if (launchedAt !== null || state.phase === 'client-open') {
      missingSince ??= now();
      // При переходе между клиентом, магазином и GTA бывают короткие промежутки.
      if (now() - missingSince < 15000) { watch(); return ok(getState()); }
      missingSince = null;
      owned = false;
      launchedAt = null;
      if (state.phase === 'connecting' || state.phase === 'launching') {
        retryManual = true;
        return publish('error', fail('rage_launch'));
      }
    }
    return idle();
  }

  async function refresh() {
    await scan();
    return poll();
  }
  async function setPath(dir) {
    if (!inspectDir(dir, 'manual', { rage: true })) return fail('gta_not_found');
    await settings.set({ gamePath: dir });
    return refresh();
  }

  async function play(expectedId) {
    const target = rageTarget(data.selected()?.id, now());
    // После обновления каталога карточка и выбранный в main адрес могут временно разойтись.
    if (expectedId !== undefined && expectedId !== target?.id) return fail('server_offline');
    const access = () => {
      const a = auth.state();
      if (!a.authed && !a.guest) return fail('invalid_session');
      if (a.mfa || a.pending || a.profile?.launcherAccess === false ||
          ['banned', 'pending'].includes(a.profile?.accountStatus)) return fail('launcher_access_denied');
      if (target?.id === lite.id && !canPlayCbt(a)) return fail('launcher_access_denied');
      const srv = data.selected();
      if (!target || srv?.id !== target.id || srv.address !== target.address ||
          ['maintenance', 'offline'].includes(srv.status)) return fail('server_offline');
    };
    const denied = access();
    if (denied) return denied;
    if (launchedAt !== null || startedAt !== null || interruptedPhase) {
      if (state.phase === 'error') return poll();
      return fail(state.running ? 'game_running' : 'busy');
    }
    publish('checking');
    await scan();
    if (!state.gta?.hasLegacy || !state.client.installed) return poll();
    if (state.conflicts.length) {
      const before = await client.processes();
      if (before.gta || before.client) return poll(before);
      if (!await dialog.confirmConflicts(state.conflicts)) return idle();
    }
    const proc = await client.processes();
    if (proc.gta || proc.client) return poll(proc);
    if (target.id === lite.id) {
      // Проверяем уровень ещё раз после поиска GTA и подтверждения конфликтов.
      const fresh = await auth.revalidate();
      if (!canPlayCbt(fresh)) { idle(); return fail(fresh.offline ? 'network_error' : 'launcher_access_denied'); }
    }
    const blocked = access();
    if (blocked) { idle(); return blocked; }
    publish('launching');
    try {
      const direct = await client.launch(state.client, retryManual || settings.get().rageManual, target.id);
      retryManual = false;
      launchedAt = now();
      missingSince = null;
      owned = true;
      log.info('rage', direct ? 'Запрос подключения отправлен' : 'Клиент запущен без аргументов');
      watch();
      return publish(direct ? 'connecting' : 'launching');
    } catch (_) {
      retryManual = true;
      return publish('error', fail('rage_launch'));
    }
  }

  const disabled = async () => fail('bad_request');
  return {
    getState, init: () => guard(refresh), refresh: () => guard(refresh),
    detect: () => guard(refresh), verify: () => guard(refresh),
    play: expectedId => guard(() => play(expectedId)),
    setPath: dir => guard(() => setPath(dir)),
    browse: () => guard(async () => {
      const folder = await dialog.pickFolder();
      return folder ? setPath(folder) : ok(getState());
    }),
    browseRage: kind => guard(async () => {
      const chosen = await dialog.pickRage(kind);
      if (!chosen) return ok(getState());
      const info = await client.locate(kind === 'folder' ? win.join(chosen, EXE) : chosen, true);
      if (!info) return fail('rage_missing');
      await scan(info);
      return poll();
    }),
    install: disabled, relocate: disabled, uninstall: disabled, cancel: disabled,
  };
}

module.exports = { createRageGame };
