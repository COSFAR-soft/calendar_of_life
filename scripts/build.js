'use strict';

/**
 * Сборка «Календаря жизни»: проверки окружения → unit-тесты → electron-builder → контроль результата.
 *
 * Запуск:
 *   npm run build              — полный цикл: проверки, unit-тесты, portable exe, проверка asar, SHA-256
 *   npm run build:dir          — только распакованный dist/win-unpacked (без exe, быстро)
 *   npm run build:raw          — «сырой» electron-builder без проверок
 *   node scripts/build.js --skip-tests | --smoke | --clean | --dir-only | --help
 *
 * Важно (см. README): логи сборки нельзя писать в каталог проекта — файл, который растёт во время
 * упаковки (например, build.log), electron-builder включает в app.asar, байтовые смещения файлов
 * в архиве разъезжаются, и приложение падает на старте. Этот скрипт пишет только в консоль
 * и в dist/ (SHA256SUMS.txt).
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);

const OPTIONS = {
  help: flag('help'),
  skipTests: flag('skip-tests'),
  smoke: flag('smoke'),
  clean: flag('clean'),
  dirOnly: flag('dir-only')
};

class BuildError extends Error {}

/**
 * Каталог артефактов: по умолчанию dist/ проекта. Флаг `--out <dir>` собирает в другой каталог —
 * например, если файлы в dist/ держит открытая IDE (Windows: EBUSY/ERROR_SHARING_VIOLATION
 * при удалении старого app.asar).
 */
function resolveOutDir() {
  const index = argv.indexOf('--out');
  if (index === -1) return path.join(ROOT, 'dist');
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) {
    throw new BuildError('флаг --out требует путь к каталогу: node scripts/build.js --out <dir>');
  }
  return path.resolve(ROOT, value);
}

const DIST = resolveOutDir();
const isDefaultDist = path.resolve(DIST) === path.join(ROOT, 'dist');

function step(title) {
  console.log(`\n=== ${title} ===`);
}

function info(message) {
  console.log(`    ${message}`);
}

function ok(message) {
  console.log(`  OK  ${message}`);
}

function fail(message) {
  console.log(`  FAIL ${message}`);
}

function humanSize(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function quoteArg(arg) {
  return /[\s"]/.test(arg) ? `"${String(arg).replace(/"/g, '\\"')}"` : String(arg);
}

/** Запускает процесс в каталоге проекта; true — код выхода 0. */
function run(command, args = [], { shell = false } = {}) {
  const result = shell
    ? spawnSync([command, ...args.map(quoteArg)].join(' '), { cwd: ROOT, stdio: 'inherit', shell: true })
    : spawnSync(command, args, { cwd: ROOT, stdio: 'inherit' });

  if (result.error) {
    fail(`не удалось запустить ${path.basename(command)}: ${result.error.message}`);
    return false;
  }
  if (result.status !== 0) {
    fail(`${path.basename(command)} завершился с кодом ${result.status}`);
    return false;
  }
  return true;
}

/** Путь к локально установленному бинарнику из node_modules/.bin. */
function localBin(name) {
  return path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);
}

// ---------------------------------------------------------------------------
// Шаги сборки
// ---------------------------------------------------------------------------

function checkEnvironment() {
  step('Проверка окружения');

  const missing = ['electron', 'electron-builder'].filter(
    (dep) => !fs.existsSync(path.join(ROOT, 'node_modules', dep))
  );
  if (missing.length > 0) {
    throw new BuildError(
      `не установлены зависимости (${missing.join(', ')}) — выполните \`npm install\` (на Windows: \`npm.cmd install\`)`
    );
  }
  info(`Node.js ${process.version}, electron ${require(path.join(ROOT, 'node_modules', 'electron', 'package.json')).version}, ` +
    `electron-builder ${require(path.join(ROOT, 'node_modules', 'electron-builder', 'package.json')).version}`);

  const icon = path.join(ROOT, 'build', 'icon.ico');
  if (!fs.existsSync(icon)) {
    info('build/icon.ico не найден — генерирую (scripts/generate-icon.js)');
    if (!run(process.execPath, [path.join(ROOT, 'scripts', 'generate-icon.js')])) {
      throw new BuildError('не удалось сгенерировать иконку — выполните `npm run icon` вручную');
    }
  }
  if (!fs.existsSync(icon)) throw new BuildError('нет build/icon.ico — иконка обязательна для сборки');
  ok('иконка build/icon.ico на месте');

  // better-sqlite3 — N-API-модуль с готовыми пребилдами; для Windows x64 нужен win32-x64.node,
  // иначе упакованное приложение упадёт на require('better-sqlite3') (без Visual Studio не пересобрать).
  const prebuild = path.join(ROOT, 'node_modules', 'better-sqlite3', 'prebuilds', 'win32-x64.node');
  if (fs.existsSync(prebuild)) {
    ok('better-sqlite3: N-API-пребилд win32-x64 на месте');
  } else {
    throw new BuildError(
      'в node_modules/better-sqlite3/prebuilds нет win32-x64.node — portable-сборка не запустится на Windows x64 ' +
        '(переустановите пакет: `npm install`, либо пересоберите: `npm run rebuild`)'
    );
  }
}

function runTests() {
  step('Unit-тесты (node --test)');
  const testDir = path.join(ROOT, 'test');
  const files = fs
    .readdirSync(testDir)
    .filter((name) => name.endsWith('.test.js'))
    .map((name) => path.join('test', name));

  if (files.length === 0) {
    info('тестов не найдено — шаг пропущен');
    return;
  }
  if (!run(process.execPath, ['--test', ...files])) {
    throw new BuildError('unit-тесты не прошли — сборка остановлена (--skip-tests игнорирует тесты)');
  }
  ok(`unit-тесты пройдены (${files.length} файла)`);
}

function runSmoke() {
  step('E2E-прогон в Electron (scripts/smoke-test.js)');
  const electronBinary = require('electron'); // в обычном Node модуль возвращает путь к electron.exe
  if (!run(electronBinary, [path.join(ROOT, 'scripts', 'smoke-test.js')])) {
    throw new BuildError('smoke-тест не прошёл — сборка остановлена');
  }
  ok('smoke-тест пройден');
}

function cleanDist() {
  step('Очистка каталога сборки');
  if (!fs.existsSync(DIST)) {
    info('каталога сборки нет — чистить нечего');
    return;
  }
  try {
    fs.rmSync(DIST, { recursive: true, force: true });
  } catch (error) {
    throw new BuildError(
      `не удалось удалить ${path.relative(ROOT, DIST) || DIST}: ${error.message} — ` +
        'закройте запущенный LifeCalendar, IDE с открытым app.asar или соберите в другой каталог (--out <dir>)'
    );
  }
  info(`каталог ${path.relative(ROOT, DIST) || DIST} удалён`);
}

function runBuilder() {
  step(OPTIONS.dirOnly ? 'electron-builder: распакованный каталог (--dir)' : 'electron-builder: portable exe (x64)');
  const bin = localBin('electron-builder');
  if (!fs.existsSync(bin)) throw new BuildError('не найден node_modules/.bin/electron-builder — выполните `npm install`');

  // В конфиге (package.json → build) уже заданы asar, files-whitelist, icon, artifactName и npmRebuild: false.
  const args = OPTIONS.dirOnly ? ['--dir', '--win', '--x64'] : ['--win', 'portable', '--x64'];
  if (!isDefaultDist) args.push(`-c.directories.output=${DIST}`);

  // На Windows .cmd-обёртку можно запустить только через shell.
  const launched = run(bin, args, { shell: process.platform === 'win32' });
  if (!launched) throw new BuildError('electron-builder завершился с ошибкой — подробности в выводе выше');
}

// ---------------------------------------------------------------------------
// Контроль результата
// ---------------------------------------------------------------------------

/** Имя portable exe из build.portable.artifactName («${productName}-${version}-portable.exe»). */
function portableArtifactName() {
  const template =
    (pkg.build && pkg.build.portable && pkg.build.portable.artifactName) || '${productName}-${version}.exe';
  return template.replace(/\$\{productName\}/g, pkg.productName).replace(/\$\{version\}/g, pkg.version);
}

/**
 * Проверка app.asar: в архив должны попасть только файлы из build.files, содержимое — совпадать
 * с исходниками (защита от «сдвига смещений», когда в архив попадает растущий во время упаковки файл),
 * а нативный модуль — лежать в архиве либо в app.asar.unpacked.
 */
function verifyAsar() {
  const resources = path.join(DIST, 'win-unpacked', 'resources');
  const asarPath = path.join(resources, 'app.asar');
  if (!fs.existsSync(asarPath)) {
    info('app.asar не найден (asar отключён в конфиге?) — проверка пропущена');
    return;
  }

  let asar;
  try {
    // @electron/asar приходит транзитивно с electron-builder; если его нет — просто пропускаем проверку.
    asar = require(require.resolve('@electron/asar', { paths: [ROOT] }));
  } catch (error) {
    info('проверка asar пропущена: пакет @electron/asar не найден в node_modules');
    return;
  }

  const entries = asar.listPackage(asarPath).map((entry) => entry.replace(/\\/g, '/'));
  const has = (entry) => entries.includes(entry);
  const unpackedPrebuild = path.join(
    resources,
    'app.asar.unpacked',
    'node_modules',
    'better-sqlite3',
    'prebuilds',
    'win32-x64.node'
  );

  const checks = [
    ['main.js, preload.js и package.json в архиве', has('/main.js') && has('/preload.js') && has('/package.json')],
    ['LICENSE в архиве (текст лицензии едет вместе с приложением)', has('/LICENSE')],
    ['renderer/index.html и renderer/app.js в архиве', has('/renderer/index.html') && has('/renderer/app.js')],
    [
      'better-sqlite3: пребилд win32-x64 в архиве или app.asar.unpacked',
      has('/node_modules/better-sqlite3/prebuilds/win32-x64.node') || fs.existsSync(unpackedPrebuild)
    ],
    ['нет посторонних *.log / *.txt', !entries.some((entry) => /\.(log|txt)$/i.test(entry))]
  ];

  // Содержимое «один в один»: любое расхождение = смещения в архиве разъехались (битый asar).
  const sameAsSource = ['main.js', 'preload.js', 'db/database.js', 'renderer/index.html', 'renderer/app.js'];
  const digest = (buffer) => crypto.createHash('sha1').update(buffer).digest('hex');
  for (const file of sameAsSource) {
    let archived = null;
    try {
      archived = asar.extractFile(asarPath, file);
    } catch (error) {
      checks.push([`${file} читается из архива`, false]);
      continue;
    }
    checks.push([
      `${file} совпадает с исходником`,
      digest(archived) === digest(fs.readFileSync(path.join(ROOT, file)))
    ]);
  }

  let failed = 0;
  for (const [name, passed] of checks) {
    if (passed) ok(`asar: ${name}`);
    else {
      fail(`asar: ${name}`);
      failed += 1;
    }
  }
  if (failed > 0) {
    throw new BuildError(
      'app.asar не прошёл проверку — приложение может не запуститься. Проверьте build.files в package.json ' +
        'и не пишите логи внутрь каталога проекта во время сборки'
    );
  }
}

function report() {
  step('Результат');
  const unpackedExe = path.join(DIST, 'win-unpacked', `${pkg.productName}.exe`);
  if (!fs.existsSync(unpackedExe)) {
    throw new BuildError(`не найден ${path.relative(ROOT, unpackedExe)} — electron-builder не создал приложение`);
  }
  info(`${path.relative(ROOT, unpackedExe)} — ${humanSize(fs.statSync(unpackedExe).size)}`);

  if (OPTIONS.dirOnly) {
    info('собран только распакованный каталог (portable exe на этом шаге не создаётся)');
    info('подсказка: старые артефакты в dist/ удалит флаг --clean');
    return;
  }

  const portablePath = path.join(DIST, portableArtifactName());
  if (!fs.existsSync(portablePath)) {
    throw new BuildError(`не найден ${path.relative(ROOT, portablePath)} — portable exe не создан`);
  }

  const size = fs.statSync(portablePath).size;
  const checksum = sha256(portablePath);
  const sumsPath = path.join(DIST, 'SHA256SUMS.txt');
  fs.writeFileSync(sumsPath, `${checksum} *${path.basename(portablePath)}\n`, 'utf8');

  ok(`${path.relative(ROOT, portablePath)} — ${humanSize(size)}`);
  info(`SHA-256: ${checksum}`);
  info(`контрольная сумма записана в ${path.relative(ROOT, sumsPath)}`);
}

// ---------------------------------------------------------------------------
// Точка входа
// ---------------------------------------------------------------------------

function printHelp() {
  console.log(`Сборка ${pkg.productName} ${pkg.version}

  node scripts/build.js                полный цикл: проверки → unit-тесты → portable exe → контроль asar → SHA-256
  node scripts/build.js --skip-tests   пропустить unit-тесты
  node scripts/build.js --smoke        дополнительно E2E-прогон в Electron (scripts/smoke-test.js)
  node scripts/build.js --clean        удалить dist/ перед сборкой
  node scripts/build.js --dir-only     только распакованный dist/win-unpacked (без portable exe)
  node scripts/build.js --out <dir>    собрать в другой каталог (если dist/ занят, например открытой IDE)
  node scripts/build.js --help         эта справка

Результат: dist/${portableArtifactName()} + dist/SHA256SUMS.txt`);
}

function main() {
  if (OPTIONS.help) {
    printHelp();
    return;
  }

  const startedAt = Date.now();
  console.log(`Сборка ${pkg.productName} ${pkg.version}: ${OPTIONS.dirOnly ? 'win-unpacked' : 'portable exe, x64'}`);
  if (!isDefaultDist) info(`каталог артефактов: ${DIST}`);

  checkEnvironment();
  if (OPTIONS.clean) cleanDist();
  if (!OPTIONS.skipTests) runTests();
  if (OPTIONS.smoke) runSmoke();
  runBuilder();

  step('Проверка упакованного приложения');
  verifyAsar();
  report();

  console.log(`\nГотово за ${((Date.now() - startedAt) / 1000).toFixed(0)} с.`);
}

try {
  main();
} catch (error) {
  if (error instanceof BuildError) {
    console.error(`\n[build] Ошибка: ${error.message}`);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
