// gesso join with a stand-in for pnpm, which installs nothing. With the real one it was tried on a new project and on two
// existing ones.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { check } from '../src/check.ts';
import { hooksAreOff, HOOKS, joinProject, oldHooks, placeHooks, typesOf } from '../src/start.ts';

const world = mkdtempSync(join(tmpdir(), 'gesso-start-'));
after(() => rmSync(world, { recursive: true, force: true }));
mkdirSync(join(world, 'bin'));
process.env.PATH = `${join(world, 'bin')}${delimiter}${process.env.PATH}`;
// add: does nothing, or fails. test: says that four tests passed.
const pnpm = (add: string) => writeFileSync(join(world, 'bin/pnpm'), `#!/bin/sh\ncase "$1" in add) ${add};; -s) echo "ℹ pass 4";; --version) echo 11.11.0;; esac\n`, { mode: 0o755 });

let root = '';
let made = 0;
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const write = (file: string, text: string) => writeFileSync(join(root, file), text);
beforeEach(() => {
  made += 1;
  root = join(world, `project-${made}`);
  mkdirSync(root);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
  pnpm('true');
});

test('the hooks land executable, and an edited or missing one is noticed', () => {
  assert.deepEqual(oldHooks(root), HOOKS);
  placeHooks(root);
  assert.deepEqual(oldHooks(root), []);
  for (const hook of HOOKS) {
    assert.ok(statSync(join(root, hook)).mode & 0o100);
    chmodSync(join(root, hook), 0o644);
    assert.deepEqual(oldHooks(root), [hook], 'Git passes over it');
    write(hook, `${read(hook)}exit 0\n`);
    assert.deepEqual(oldHooks(root), [hook]);
    placeHooks(root);
    assert.deepEqual(oldHooks(root), []);
  }
});

// Until 0.6.1 `gesso fix` wrote over it: a project that had joined with its own prepare-commit-msg lost it to 0.6.0.
test("a project's own hook is left alone and named, by fix and by check", async () => {
  const mine = '#!/bin/sh\necho "Ticket: 12" >> "$1"\n';
  placeHooks(root);
  write('.githooks/prepare-commit-msg', mine);
  write('gesso.json', '{ "kinds": ["node"], "ships": "main" }');
  write('eslint.config.js', 'export default [];\n');
  const fix = spawnSync(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), 'fix'], { cwd: root, encoding: 'utf8' });
  assert.equal(fix.status, 1);
  assert.match(fix.stderr, /prepare-commit-msg: this project's own, so it was left as it is/);
  assert.equal(read('.githooks/prepare-commit-msg'), mine);
  const hooks = (await check(root, true)).find(({ name }) => name === 'push hook');
  assert.match(hooks?.output ?? '', /this project's own/);
});

// lucastraba/gesso#2: `pnpm add` in a fresh clone installs gesso without running "prepare".
test('a clone whose hooks are off fails the check, and fix switches them on', async () => {
  const { CI } = process.env;
  delete process.env.CI;
  try {
    placeHooks(root);
    write('gesso.json', '{ "kinds": ["node"], "ships": "main" }');
    write('eslint.config.js', 'export default [];\n');
    const said = async () => (await check(root, true)).find(({ name }) => name === 'push hook')?.output;
    const fix = () => spawnSync(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), 'fix'], { cwd: root, encoding: 'utf8' });
    assert.match(await said() ?? '', /doesn't run the hooks in this clone.*\nTo switch them on: pnpm gesso fix$/);
    // Somebody's own hooks would stop running, as with join.
    mkdirSync(join(root, '.git/hooks'), { recursive: true });
    writeFileSync(join(root, '.git/hooks/post-commit'), '#!/bin/sh\n', { mode: 0o755 });
    const stopped = fix();
    assert.equal(stopped.status, 1);
    assert.match(stopped.stderr, /hooks of its own \(post-commit in /);
    assert.match(await said() ?? '', /hooks of its own/);
    rmSync(join(root, '.git/hooks/post-commit'));
    // A folder of the same name somewhere else, or one that is gone. It was set by somebody, so it is theirs to change.
    execFileSync('git', ['config', 'core.hooksPath', '/gone/.githooks'], { cwd: root });
    assert.equal(fix().status, 1);
    assert.match(await said() ?? '', /takes its hooks from \/gone\/\.githooks/);
    execFileSync('git', ['config', '--unset', 'core.hooksPath'], { cwd: root });
    fix();
    assert.equal(execFileSync('git', ['config', 'core.hooksPath'], { cwd: root, encoding: 'utf8' }).trim(), '.githooks');
    assert.equal(await said(), undefined);
    execFileSync('git', ['config', 'core.hooksPath', join(root, '.githooks')], { cwd: root });
    assert.equal(await said(), undefined, 'the same folder, written in full');
    // From a worktree that is the main checkout's folder, and nobody looked whether the hooks in there are current.
    const copy = `${root}-copy`;
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'start'], { cwd: root });
    execFileSync('git', ['worktree', 'add', '-q', '--detach', copy], { cwd: root });
    placeHooks(copy);
    assert.match(hooksAreOff(copy) ?? '', /takes its hooks from/);
    execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: root });
    assert.equal(hooksAreOff(copy), null);
    execFileSync('git', ['config', '--unset', 'core.hooksPath'], { cwd: root });
    process.env.CI = '1';
    assert.equal(await said(), undefined, 'nobody pushes from the clone of a build machine');
    delete process.env.CI;
    rmSync(join(root, '.git'), { recursive: true });
    assert.equal(await said(), undefined, 'the copy a push is checked in is no repository');
  } finally {
    if (CI !== undefined) process.env.CI = CI;
  }
});

test('an empty folder gets a start, and joins once', () => {
  joinProject(root);
  for (const file of ['src/main.ts', 'test/main.test.ts', 'tsconfig.json', 'CLAUDE.md', 'AGENTS.md', 'eslint.config.js', ...HOOKS]) assert.ok(existsSync(join(root, file)), file);
  assert.equal(JSON.parse(read('gesso.json')).tests[0].atLeast, 4);
  assert.equal(JSON.parse(read('gesso.json')).ships, 'main');
  assert.throws(() => joinProject(root), /already has/);
});

test('a failed install leaves an empty folder empty, so that the next try starts over', () => {
  pnpm('exit 1');
  assert.throws(() => joinProject(root), /pnpm add .* failed/);
  assert.deepEqual(readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory() && !`${entry.parentPath}/`.includes('/.git/')).map(({ name }) => name), []);
  pnpm('true');
  assert.match(joinProject(root)[0] ?? '', /new project/);
});

test('an existing project keeps its own prepare step', () => {
  write('package.json', '{ "name": "old", "scripts": { "prepare": "make types", "check": "tsc && ./more.sh", "test": "x" } }');
  const said = joinProject(root).join('\n');
  assert.equal(JSON.parse(read('package.json')).scripts.prepare, 'node .githooks/switch-on && make types');
  assert.equal(JSON.parse(read('package.json')).packageManager, 'pnpm@11.11.0');
  assert.match(said, /"pnpm check" was "tsc && \.\/more\.sh"/);
});

test('a project without a package.json keeps running its .js files as it did', () => {
  write('engine.js', 'module.exports = 1;\n');
  joinProject(root);
  assert.equal(JSON.parse(read('package.json')).type, undefined);
  assert.ok(existsSync(join(root, 'eslint.config.mjs')));
});

test('the test script that npm init writes is no test', () => {
  write('package.json', '{ "name": "old", "scripts": { "test": "echo \\"Error: no test specified\\" && exit 1" } }');
  joinProject(root);
  assert.deepEqual(JSON.parse(read('gesso.json')).tests, []);
});

test('a pnpm version that is already pinned stays', () => {
  write('package.json', '{ "name": "old", "packageManager": "pnpm@10.20.0" }');
  joinProject(root);
  assert.equal(JSON.parse(read('package.json')).packageManager, 'pnpm@10.20.0');
});

test("a project's own lint config or hook is never written over", () => {
  write('package.json', '{ "name": "old" }');
  write('eslint.config.js', 'export default [mine];\n');
  mkdirSync(join(root, '.githooks'));
  for (const hook of HOOKS) write(hook, '#!/bin/sh\nmake check\n');
  assert.throws(() => joinProject(root), /Nothing was changed[\s\S]*eslint\.config\.js[\s\S]*pre-push[\s\S]*prepare-commit-msg/);
  assert.equal(read('eslint.config.js'), 'export default [mine];\n');
  assert.equal(existsSync(join(root, 'gesso.json')), false);
});

test("a hook in Git's own folder would stop running, so it is named first", () => {
  mkdirSync(join(root, '.git/hooks'), { recursive: true });
  write('.git/hooks/pre-commit', '#!/bin/sh\nscan-secrets\n');
  joinProject(root); // Git doesn't run it like this
  rmSync(join(root, 'gesso.json'));
  execFileSync('git', ['config', '--unset', 'core.hooksPath'], { cwd: root });
  rmSync(join(root, '.githooks'), { recursive: true });
  for (const file of readdirSync(root).filter((name) => name.startsWith('eslint.config'))) rmSync(join(root, file));
  chmodSync(join(root, '.git/hooks/pre-commit'), 0o755);
  assert.throws(() => joinProject(root), /\.git\/hooks\/pre-commit/);
});

// Found by Codex in Wordhoard, which strangers clone: "prepare" set core.hooksPath over what was there, and passed when it couldn't.
test('an install switches the hooks on, but never somebody else\'s off, and fails when it can not', () => {
  const config = () => spawnSync('git', ['config', '--local', 'core.hooksPath'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  const install = (env = {}) => {
    const { status, stderr } = spawnSync(process.execPath, ['.githooks/switch-on'], { cwd: root, encoding: 'utf8', env: { ...process.env, CI: '', ...env } });
    return { status, stderr };
  };
  placeHooks(root);
  for (const type of ['module', 'commonjs']) {
    write('package.json', `{ "type": "${type}" }`);
    assert.deepEqual(install(), { status: 0, stderr: '' });
    assert.equal(config(), '.githooks');
    execFileSync('git', ['config', '--unset', 'core.hooksPath'], { cwd: root });
  }
  mkdirSync(join(root, '.git/hooks'), { recursive: true });
  // Leftovers that Git doesn't run keep nothing off.
  mkdirSync(join(root, '.git/hooks/pre-commit-backup'));
  for (const name of ['.DS_Store', 'pre-push.bak', 'pre-push.sample', 'pre-push-old', 'helper']) writeFileSync(join(root, '.git/hooks', name), '#!/bin/sh\n', { mode: 0o755 });
  write('.git/hooks/pre-commit', '#!/bin/sh\n');
  assert.deepEqual(install(), { status: 0, stderr: '' });
  assert.equal(config(), '.githooks');
  execFileSync('git', ['config', '--unset', 'core.hooksPath'], { cwd: root });
  chmodSync(join(root, '.git/hooks/pre-commit'), 0o755);
  assert.equal(install().status, 0);
  assert.match(install().stderr, /hooks of its own \(pre-commit in/);
  assert.equal(config(), '');
  rmSync(join(root, '.git/hooks/pre-commit'));
  execFileSync('git', ['config', 'core.hooksPath', '/dev/null'], { cwd: root });
  assert.equal(install().status, 0);
  assert.match(install().stderr, /takes its hooks from \/dev\/null/);
  assert.equal(config(), '/dev/null');
  execFileSync('git', ['config', '--unset', 'core.hooksPath'], { cwd: root });

  chmodSync(join(root, '.git'), 0o555); // Git can't put its lock beside the config
  try {
    assert.equal(install().status, 1);
    assert.match(install().stderr, /could not be switched on: .*config/);
    assert.equal(install({ CI: 'true' }).status, 0);
  } finally {
    chmodSync(join(root, '.git'), 0o755);
  }
  rmSync(join(root, '.git'), { recursive: true });
  assert.deepEqual(install(), { status: 0, stderr: '' }, 'an archive or a package');
});

test('fix renews the old "prepare" and leaves the rest of it', async () => {
  placeHooks(root);
  write('gesso.json', '{ "kinds": ["node"], "ships": "main" }');
  write('eslint.config.js', 'export default [];\n');
  for (const [before, after] of [
    ['git config core.hooksPath .githooks || true', 'node .githooks/switch-on'],
    ['git config core.hooksPath .githooks || exit 0', 'node .githooks/switch-on'],
    ['(git config core.hooksPath .githooks || true) && tsc', 'node .githooks/switch-on && tsc'],
  ]) {
    write('package.json', `{\n    "type": "module",\n  "scripts": { "prepare": "${before}" }\n}\n`);
    assert.match((await check(root, true)).find(({ name }) => name === 'push hook')?.output ?? '', /from before gesso 0\.6\.2/);
    spawnSync(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), 'fix'], { cwd: root });
    assert.equal(read('package.json'), `{\n    "type": "module",\n  "scripts": { "prepare": "${after}" }\n}\n`);
  }
});

// Rug Pull, 31 Dec 2026: with pnpm's hoisted layout the command is a link to this file, and "gesso" could not be started.
test('the command can be started as it lies in the repository', () => {
  assert.match(execFileSync('git', ['ls-files', '-s', 'dist/cli.js', 'hooks'], { cwd: join(import.meta.dirname, '..'), encoding: 'utf8' }), /^(100755 .*\n){4}$/);
});

test('the hook only runs the gesso that the pushed commit asks for', () => {
  const pin = (address: string) => {
    write('package.json', `{ "devDependencies": { "gesso": "${address}" } }`);
    execFileSync('git', ['add', 'package.json'], { cwd: root });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'pin'], { cwd: root });
  };
  mkdirSync(join(root, 'node_modules/gesso/dist'), { recursive: true });
  write('node_modules/gesso/package.json', '{\n  "name": "gesso",\n  "version": "1.2.3"\n}\n');
  // Passes on what it was given, as the real one needs it: without the commits it would let everything through.
  write('node_modules/gesso/dist/cli.js', "console.log('checked ' + process.argv.slice(2).join(' ') + ': ' + require('fs').readFileSync(0, 'utf8').trim());\n");
  write('pnpm-lock.yaml', '');
  placeHooks(root);
  const zeros = '0'.repeat(40);
  const at = (commit: string) => execFileSync('git', ['rev-parse', commit], { cwd: root, encoding: 'utf8' }).trim();
  const push = (...lines: string[]) => spawnSync('sh', [join(root, '.githooks/pre-push'), 'origin', 'somewhere'], { cwd: root, encoding: 'utf8', input: (lines.length ? lines : [`refs/heads/main ${at('HEAD')} refs/heads/main ${zeros}`]).map((line) => `${line}\n`).join('') });
  for (const address of ['github:lucastraba/gesso#v1.2.3', 'git+https://github.com/lucastraba/gesso.git#v1.2.3']) {
    pin(address);
    assert.equal(push().stdout, `checked push origin somewhere: refs/heads/main ${at('HEAD')} refs/heads/main ${zeros}\n`, address);
  }
  pin('github:lucastraba/gesso#v1.3.0');
  assert.equal(push().status, 1);
  assert.match(push().stderr, /asks for \(1\.3\.0\)[\s\S]*pnpm install/);
  // Until 0.6.2 the version was read from what is checked out, whatever was pushed.
  const older = `refs/heads/release ${at('HEAD~1')} refs/heads/main ${zeros}`;
  assert.equal(push(older).stdout, `checked push origin somewhere: ${older}\n`);
  assert.equal(push(older, older.replace('main', 'next')).stdout, `checked push origin somewhere: ${older}\n${older.replace('main', 'next')}\n`);
  const both = push(older, `refs/heads/main ${at('HEAD')} refs/heads/next ${zeros}`);
  assert.equal(both.status, 1);
  assert.match(both.stderr, /different versions of gesso \(1\.2\.3 1\.3\.0\)\. Push one branch at a time/);
  execFileSync('git', ['checkout', '-q', '-b', 'other', 'HEAD~1'], { cwd: root });
  assert.equal(push(`refs/heads/main ${at('main')} refs/heads/main ${zeros}`).status, 1, 'the gesso here is right for what is checked out only');
  for (const nothing of [`(delete) ${zeros} refs/heads/old ${at('main')}`, `refs/tags/v1 ${at('main')} refs/tags/v1 ${zeros}`]) assert.deepEqual([push(nothing).status, push(nothing).stdout], [0, '']);
});

test('a tsconfig that refers to others is followed, and read the way TypeScript reads it', () => {
  assert.deepEqual(typesOf(root, ['node']), []);
  mkdirSync(join(root, 'src'));
  write('src/App.vue', '<template><p /></template>\n');
  write('tsconfig.json', '{ "include": ["src"] }');
  assert.deepEqual(typesOf(root, ['vue']), ['vue-tsc --noEmit -p .']);
  write('src/a.ts', 'export {};\n');
  write('tsconfig.json', '{\n  "files": [],\n  "references": [\n    // { "path": "./gone" },\n    { "path": "./tsconfig.app.json" },\n    { "path": "./web(it\'s old)" }\n  ]\n}\n');
  assert.deepEqual(typesOf(root, ['node']), ['tsc --noEmit -p tsconfig.app.json', String.raw`tsc --noEmit -p 'web(it'\''s old)'`]);
  write('base.json', '{ "include": ["src"] }');
  write('tsconfig.json', '{ "extends": "./base.json", "files": [], "references": [{ "path": "./lib" }] }');
  assert.deepEqual(typesOf(root, ['node']), ['tsc --noEmit -p .', 'tsc --noEmit -p lib']);
});

test('a project with .vue files gets the Vue rules, wherever vue itself is listed', () => {
  mkdirSync(join(root, 'apps/web'), { recursive: true });
  write('package.json', '{ "name": "old" }');
  write('apps/web/App.vue', '<template><p /></template>\n');
  joinProject(root);
  assert.deepEqual(JSON.parse(read('gesso.json')).kinds, ['vue']);
  write('tsconfig.json', '{ "files": [], "references": [{ "path": "./apps/web" }] }');
  assert.deepEqual(typesOf(root, ['vue']), ['vue-tsc --noEmit -p apps/web']);
  mkdirSync(join(root, 'apps/web/node_modules/.bin'), { recursive: true });
  write('apps/web/node_modules/.bin/vue-tsc', '');
  assert.deepEqual(typesOf(root, ['vue']), ['apps/web/node_modules/.bin/vue-tsc --noEmit -p apps/web']);
});
