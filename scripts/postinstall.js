'use strict';

/**
 * postinstall: пересборка нативных модулей под Electron (electron-rebuild).
 *
 * better-sqlite3 >= 13 собирается на N-API и поставляется с готовыми бинарниками
 * (node_modules/better-sqlite3/prebuilds/<platform>-<arch>.node), которые работают
 * и в Node.js, и в Electron без перекомпиляции. Для таких модулей electron-rebuild
 * не нужен (и не сможет собрать их без MSVC Build Tools).
 *
 * Скрипт запускает electron-rebuild только если у нативного модуля нет
 * N-API-пребилда под текущую платформу. Принудительно: `npm run rebuild`.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const NATIVE_MODULES = ['better-sqlite3'];

function getPackageDir(name) {
  try {
    return path.dirname(require.resolve(`${name}/package.json`, { paths: [ROOT] }));
  } catch (error) {
    return null;
  }
}

/** true, если модуль построен на N-API и для текущей платформы есть готовый бинарник. */
function hasNapiPrebuild(packageDir) {
  if (!packageDir) return false;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
    const isNapi = Boolean(pkg.dependencies && pkg.dependencies['node-addon-api']);
    if (!isNapi) return false;

    const prebuildsDir = path.join(packageDir, 'prebuilds');
    if (!fs.existsSync(prebuildsDir)) return false;

    const candidates = [`${process.platform}-${process.arch}.node`];
    if (process.platform === 'linux') candidates.push(`linuxmusl-${process.arch}.node`);

    const available = fs.readdirSync(prebuildsDir);
    return candidates.some((file) => available.includes(file));
  } catch (error) {
    return false;
  }
}

function runElectronRebuild() {
  const binName = process.platform === 'win32' ? 'electron-rebuild.cmd' : 'electron-rebuild';
  const localBin = path.join(ROOT, 'node_modules', '.bin', binName);
  const result = fs.existsSync(localBin)
    ? spawnSync(localBin, [], { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' })
    : spawnSync('npx', ['--no-install', 'electron-rebuild'], { cwd: ROOT, stdio: 'inherit', shell: true });

  if (result.status !== 0) {
    console.warn(
      '\n[postinstall] electron-rebuild завершился с ошибкой. ' +
        'Если приложению всё же нужна пересборка нативного модуля, выполните `npm run rebuild` вручную ' +
        '(на Windows потребуются Visual Studio Build Tools).\n'
    );
  }
}

function main() {
  const needsRebuild = NATIVE_MODULES.filter((name) => {
    const dir = getPackageDir(name);
    return dir !== null && !hasNapiPrebuild(dir);
  });

  if (needsRebuild.length === 0) {
    console.log(
      '[postinstall] better-sqlite3 (N-API) уже содержит пребилд для текущей платформы — electron-rebuild не требуется.'
    );
    return;
  }

  console.log(`[postinstall] Требуется пересборка нативных модулей под Electron: ${needsRebuild.join(', ')}`);
  runElectronRebuild();
}

main();
