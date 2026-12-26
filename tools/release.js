'use strict';
/**
 * Выпуск новой версии лаунчера: npm run release -- [--notes "что нового"]
 *  1) тесты; 2) сборка установщика (dist/); 3) релиз v<версия> на GitHub 4one-rp-dev/launcher с latest.yml,
 *     установщиком и .blockmap. Тестовые сборки публикуются как предварительные.
 *     Автообновление на стабильном канале предлагается только для обычных версий.
 * Версию поднимайте в package.json заранее (npm version patch --no-git-tag-version): тот же номер второй раз не выйдет.
 * Нужен gh (GitHub CLI) с доступом к репозиторию.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const { owner, repo } = { owner: '4one-rp-dev', repo: 'launcher' };
const ver = pkg.version; const tag = `v${ver}`;
const argNotes = process.argv.indexOf('--notes');
const notes = argNotes > 0 ? process.argv[argNotes + 1] : `4ONE Launcher ${ver}`;
// оболочка нужна только для npm/npx (.cmd в Windows); gh — обычный exe, ему пути с пробелами передаём как есть
const run = (cmd, args, opts) => execFileSync(cmd, args, Object.assign({ cwd: root, stdio: 'inherit', shell: process.platform === 'win32' && /^(npm|npx)$/.test(cmd) }, opts || {}));

// тот же тег уже выпущен — останавливаемся до сборки
try { execFileSync('gh', ['release', 'view', tag, '--repo', `${owner}/${repo}`], { cwd: root, stdio: 'ignore' }); console.error(`Релиз ${tag} уже есть. Поднимите версию в package.json.`); process.exit(1); } catch (_) { /* релиза нет — продолжаем */ }

run('npm', ['test']);
run('npx', ['electron-builder', '--win', 'nsis', '--x64', '--publish', 'never']);
const exe = `4ONE-Launcher-Setup-${ver}.exe`;
const files = ['latest.yml', exe, `${exe}.blockmap`].map((f) => path.join(root, 'dist', f));
for (const f of files) if (!fs.existsSync(f)) { console.error(`Нет файла ${f}`); process.exit(1); }
// тег — на собранный коммит (он должен быть уже запушен), а не на ветку по умолчанию
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim();
const prerelease = ver.split('+')[0].includes('-');
const channel = prerelease ? ['--prerelease', '--latest=false'] : ['--latest'];
run('gh', ['release', 'create', tag, ...files, '--repo', `${owner}/${repo}`, '--target', sha, '--title', `4ONE Launcher ${ver}`, '--notes', notes, ...channel]);
console.log(prerelease ? `Опубликована тестовая версия ${tag}.` : `Опубликована стабильная версия ${tag}.`);
