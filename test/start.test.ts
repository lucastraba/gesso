// gesso join with a stand-in for pnpm, which installs nothing. With the real one it was tried on a new project and on two
// existing ones.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { HOOK, isHookCurrent, joinProject, placeHook, typesOf } from '../src/start.ts';

const world = mkdtempSync(join(tmpdir(), 'gesso-start-'));
after(() => rmSync(world, { recursive: true, force: true }));
mkdirSync(join(world, 'bin'));
process.env.PATH = `${join(world, 'bin')}${delimiter}${process.env.PATH}`;
// add: does nothing, or fails. test: says that four tests passed.
const pnpm = (add: string) => writeFileSync(join(world, 'bin/pnpm'), `#!/bin/sh\ncase "$1" in add) ${add};; -s) echo "ℹ pass 4";; esac\n`, { mode: 0o755 });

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

test('the hook lands executable, and an edited one is noticed', () => {
  assert.equal(isHookCurrent(root), false);
  placeHook(root);
  assert.equal(isHookCurrent(root), true);
  assert.ok(statSync(join(root, HOOK)).mode & 0o100);
  write(HOOK, '#!/bin/sh\n');
  assert.equal(isHookCurrent(root), false);
});

test('an empty folder gets a start, and joins once', () => {
  joinProject(root);
  for (const file of ['src/main.ts', 'test/main.test.ts', 'tsconfig.json', 'CLAUDE.md', 'AGENTS.md', 'eslint.config.js', HOOK]) assert.ok(existsSync(join(root, file)), file);
  assert.equal(JSON.parse(read('gesso.json')).tests[0].atLeast, 4);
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

test("a project's own lint config or hook is never written over", () => {
  write('package.json', '{ "name": "old" }');
  write('eslint.config.js', 'export default [mine];\n');
  mkdirSync(join(root, '.githooks'));
  write(HOOK, '#!/bin/sh\nmake check\n');
  assert.throws(() => joinProject(root), /Nothing was changed[\s\S]*eslint\.config\.js[\s\S]*pre-push/);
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
  placeHook(root);
  const push = () => spawnSync('sh', [join(root, HOOK)], { cwd: root, encoding: 'utf8' });
  for (const address of ['github:lucastraba/gesso#v1.2.3', 'git+https://github.com/lucastraba/gesso.git#v1.2.3']) {
    pin(address);
    assert.equal(push().stdout, 'checked\n', address);
  }
  pin('github:lucastraba/gesso#v1.3.0');
  assert.equal(push().status, 1);
  assert.match(push().stderr, /pnpm install/);
});

test('a tsconfig that only refers to others is followed, because by itself it checks nothing', () => {
  assert.deepEqual(typesOf(root, ['node']), []);
  write('tsconfig.json', '{ "include": ["src"] }');
  assert.deepEqual(typesOf(root, ['node']), ['tsc --noEmit -p .']);
  write('tsconfig.json', '{\n  "files": [],\n  "references": [{ "path": "./tsconfig.app.json" }, { "path": "./tsconfig.node.json" }]\n}\n');
  assert.deepEqual(typesOf(root, ['vue']), ['vue-tsc --noEmit -p tsconfig.app.json', 'vue-tsc --noEmit -p tsconfig.node.json']);
  write('tsconfig.json', '{ "files": [], "include": ["src"], "references": [{ "path": "./my lib" }] }');
  assert.deepEqual(typesOf(root, ['node']), ['tsc --noEmit -p .', 'tsc --noEmit -p "my lib"']);
});
