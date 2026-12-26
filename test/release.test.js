'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { runInNewContext } = require('node:vm');

// Inspect the release command without running the builder, git or gh.
function release(version) {
  const calls = [];
  const dependencies = {
    fs: { existsSync: () => true, readFileSync: () => JSON.stringify({ version }) },
    path,
    child_process: { execFileSync(command, args) {
      calls.push([command, ...args]);
      if (args[1] === 'view') throw Error('no tag');
      if (command === 'git') return 'abcdef';
    } },
  };
  runInNewContext(fs.readFileSync(path.join(__dirname, '../tools/release.js'), 'utf8'), {
    __dirname, process: { argv: [], platform: 'win32' }, require: name => dependencies[name],
  });
  const build = calls.find(([name]) => name === 'npx');
  assert.ok(build.includes('--x64'));
  assert.equal(build[build.indexOf('--publish') + 1], 'never');
  const create = calls.find(([name, cmd, action]) => name === 'gh' && cmd === 'release' && action === 'create');
  assert.equal(create[create.indexOf('--target') + 1], 'abcdef');
  return create;
}

test('ЗБТ публикуется отдельно от стабильного канала', () => {
  const args = release('1.1.1-cbt.4');
  assert.ok(args.includes('--prerelease') && args.includes('--latest=false'));
  assert.ok(!args.includes('--latest'));
});

test('Стабильный релиз остаётся в канале автообновлений', () => {
  const args = release('1.1.1');
  assert.ok(args.includes('--latest') && !args.includes('--prerelease'));
});
