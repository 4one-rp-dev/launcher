'use strict';
const fs = require('fs');
const path = require('path');
const { win32: win } = path;
const { spawn, execFile } = require('child_process');
const { decodeConsole } = require('../console-text');
const { readFileVersion } = require('../gta/pe-version');
const { production, rageTarget } = require('../platforms');

const EXE = 'ragemp_v.exe';
const protocolKey = 'HKCR\\rage';

function localExe(p) {
  if (typeof p !== 'string' || !/^[a-z]:\\/i.test(p) || /[":*?<>|\x00-\x1f]/.test(p.slice(2))) return false;
  return win.normalize(p) === p && win.basename(p).toLowerCase() === EXE;
}

// Не запускаем строку из реестра. Поддерживаем только привязку к одному EXE с одним аргументом.
function handlerExe(command) {
  const m = /^"([^"]+)"\s+"%1"$/i.exec(command.trim());
  return m && localExe(m[1]) ? m[1] : '';
}

function isExecutable(p) {
  let fd;
  try {
    if (!fs.lstatSync(p).isFile() || !localExe(fs.realpathSync.native(p))) return false;
    fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(64);
    if (fs.readSync(fd, buf, 0, 64, 0) !== 64 || buf.readUInt16LE(0) !== 0x5a4d) return false;
    const offset = buf.readUInt32LE(60);
    if (offset < 64 || fs.readSync(fd, buf, 0, 26, offset) !== 26) return false;
    const flags = buf.readUInt16LE(22);
    return buf.readUInt32LE(0) === 0x4550 && [0x14c, 0x8664].includes(buf.readUInt16LE(4)) &&
      (flags & 0x2002) === 2 && [0x10b, 0x20b].includes(buf.readUInt16LE(24));
  } catch (_) { return false; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function windowsTool(name, args) {
  const exe = win.join(process.env.SystemRoot || 'C:\\Windows', 'System32', name);
  return new Promise((resolve, reject) => {
    execFile(exe, args, { windowsHide: true, timeout: 6000, encoding: 'buffer' },
      (err, out) => err ? reject(err) : resolve(decodeConsole(out)));
  });
}

async function registryValue(key, name) {
  try {
    const out = await windowsTool('reg.exe', ['query', key, ...(name ? ['/v', name] : ['/ve'])]);
    return out.match(/\sREG_SZ\s+([^\r\n]+)/i)?.[1].trim() || '';
  } catch (_) { return ''; }
}

function conflicts(dir) {
  const found = ['FloVMP.asi', 'dinput8.dll', 'ScriptHookV.dll', 'FloVMP-mods'].filter(f => fs.existsSync(path.join(dir, f)));
  const file = path.join(dir, 'commandline.txt');
  try {
    if (fs.lstatSync(file).isFile() && fs.statSync(file).size < 65536 &&
        /flovmp|-nobattleye/i.test(fs.readFileSync(file, 'utf8'))) found.push('commandline.txt');
  } catch (_) { /* файл необязателен */ }
  return found;
}

function createRageClient(deps = {}) {
  const env = deps.env || process.env;
  const windows = (deps.platform || process.platform) === 'win32';
  const valid = p => windows && localExe(p) && (deps.validate || isExecutable)(p);
  const query = deps.query || registryValue;
  const hasProtocol = deps.hasProtocol || (() => windowsTool('reg.exe', ['query', protocolKey, '/v', 'URL Protocol']));
  async function handler() {
    if (!windows) return '';
    // REG_SZ у URL Protocol часто пустой, проверяем наличие значения отдельно.
    try {
      if (!await hasProtocol()) return '';
      return handlerExe(await query(protocolKey + '\\shell\\open\\command'));
    } catch (_) { return ''; }
  }

  async function locate(saved, only = false) {
    if (!windows) return null;
    const registered = await handler();
    const candidates = [saved];
    if (!only && !valid(saved)) {
      candidates.push(registered);
      for (const hive of ['HKCU', 'HKLM']) {
        const value = await query(hive + '\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\' + EXE);
        candidates.push(value.replace(/^"([^"]+)"$/, '$1'));
      }
      for (const base of [env.SystemDrive && env.SystemDrive + '\\', 'C:\\', 'D:\\', env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA,
        env.USERPROFILE && win.join(env.USERPROFILE, 'Documents')].filter(Boolean)) {
        for (const dir of ['RAGEMP', 'RAGE Multiplayer']) candidates.push(win.join(base, dir, EXE));
      }
    }
    const exe = candidates.find(valid);
    if (!exe) return null;
    let freeGiB = null;
    try {
      const space = await (deps.statfs || fs.promises.statfs)(win.dirname(exe));
      freeGiB = Math.floor(space.bavail * space.bsize / 2 ** 30);
    } catch (_) { /* диск кэша может отличаться, это только подсказка */ }
    return { exe, direct: registered.toLowerCase() === exe.toLowerCase(), freeGiB, version: (deps.version || readFileVersion)(exe) || '' };
  }

  async function processes() {
    if (!windows) return {};
    const list = await (deps.tasklist || windowsTool)('tasklist.exe', ['/FO', 'CSV', '/NH']);
    const names = new Set(Array.from(list.matchAll(/^"([^"]+)"/gm), m => m[1].toLowerCase()));
    if (!names.size) throw new Error('tasklist');
    const gta = ['GTA5.exe', 'GTA5_Enhanced.exe'].find(n => names.has(n.toLowerCase()));
    return { gta, client: names.has(EXE) || names.has('ragemp.exe') };
  }

  async function launch(info, manual, id = production.id) {
    const direct = !manual && info.direct && (await handler()).toLowerCase() === info.exe.toLowerCase();
    if (!valid(info.exe)) throw new Error('invalid path');
    const target = rageTarget(id, (deps.now || Date.now)());
    if (!target) throw new Error('invalid server');
    const args = direct ? ['rage://v/connect?ip=' + target.address] : [];
    await new Promise((resolve, reject) => {
      const child = (deps.spawn || spawn)(info.exe, args, { cwd: win.dirname(info.exe), detached: true, stdio: 'ignore', shell: false });
      child.once('error', reject);
      child.once('spawn', () => { child.unref(); resolve(); });
    });
    return direct;
  }
  return { locate, launch, processes, conflicts };
}

module.exports = { createRageClient, localExe, handlerExe, isExecutable, conflicts, EXE };
