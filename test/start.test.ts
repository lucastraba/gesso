// gesso join with a stand-in for pnpm, which installs nothing. With the real one it was tried on a new project and on two
// existing ones.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { HOOKS, joinProject, oldHooks, placeHooks, typesOf } from '../src/start.ts';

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
    write(hook, '#!/bin/sh\n');
    assert.deepEqual(oldHooks(root), [hook]);
    placeHooks(root);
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
  assert.equal(JSON.parse(read('package.json')).scripts.prepare, '(git config core.hooksPath .githooks || true) && make types');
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
  assert.throws(() => joinProject(root), /\.git\/hooks\/pre-commit/);
});

test('the hook only runs the gesso that the commit asks for', () => {
  const pin = (address: string) => {
    write('package.json', `{ "devDependencies": { "gesso": "${address}" } }`);
    execFileSync('git', ['add', 'package.json'], { cwd: root });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'pin'], { cwd: root });
  };
  mkdirSync(join(root, 'node_modules/gesso/dist'), { recursive: true });
  write('node_modules/gesso/package.json', '{\n  "name": "gesso",\n  "version": "1.2.3"\n}\n');
  write('node_modules/gesso/dist/cli.js', "console.log('checked');\n");
  write('pnpm-lock.yaml', '');
  placeHooks(root);
  const push = () => spawnSync('sh', [join(root, '.githooks/pre-push')], { cwd: root, encoding: 'utf8' });
  for (const address of ['github:lucastraba/gesso#v1.2.3', 'git+https://github.com/lucastraba/gesso.git#v1.2.3']) {
    pin(address);
    assert.equal(push().stdout, 'checked\n', address);
  }
  pin('github:lucastraba/gesso#v1.3.0');
  assert.equal(push().status, 1);
  assert.match(push().stderr, /pnpm install/);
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
