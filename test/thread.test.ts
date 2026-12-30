// The line that says which conversation a commit comes from, with real commits: git decides when it calls the hook.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';

const world = mkdtempSync(join(tmpdir(), 'gesso-thread-'));
after(() => rmSync(world, { recursive: true, force: true }));
const hooks = join(import.meta.dirname, '../hooks');

let root = '';
let made = 0;
let who: Record<string, string> = {};
const plain = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(T3CODE_|CODEX_|HERMES_|GIT_)/.test(name)));
const settings = { 'user.name': 't', 'user.email': 't@t', 'commit.gpgsign': 'false', 'core.hooksPath': hooks };
const run = (...args: string[]) => spawnSync('git', [...Object.entries(settings).flatMap(([name, value]) => ['-c', `${name}=${value}`]), ...args], { cwd: root, encoding: 'utf8', env: { ...plain, ...who } });
const git = (...args: string[]): string => {
  const { status, stdout, stderr } = run(...args);
  assert.equal(status, 0, `git ${args.join(' ')}: ${stderr}`);
  return stdout.trim();
};
const write = (file: string, text: string) => writeFileSync(join(root, file), text);
const commit = (file: string, message = `Change ${file}`) => {
  write(file, `${file} ${Math.random()}\n`);
  git('add', file);
  git('commit', '-q', '-m', message);
};
const message = (at = 'HEAD') => git('log', '-1', '--format=%B', at);
const thread = (at = 'HEAD') => git('log', '-1', '--format=%(trailers:key=T3-Thread,valueonly)', at);
const lines = (at = 'HEAD') => message(at).split('\n').filter((line) => line.includes('T3-Thread')).length;

const HERE = { T3CODE_THREAD_ID: 'mcp:launch:e621' };
const THERE = { T3CODE_THREAD_ID: 'aaaa-bbbb' };

beforeEach(() => {
  made += 1;
  who = {};
  root = join(world, `p${made}`);
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  write('gesso.json', '{\n  "kinds": ["node"],\n  "ships": "main",\n  "public": false\n}\n');
  git('add', 'gesso.json');
  git('commit', '-q', '-m', 'Start');
});

test('a commit made in a thread names it, once, and says nothing else', () => {
  who = HERE;
  commit('a');
  assert.equal(message(), 'Change a\n\nT3-Thread: mcp:launch:e621');
  commit('b', 'Repair the list\n\nIt lost the last line.\n\nFixes: #12');
  assert.equal(message(), 'Repair the list\n\nIt lost the last line.\n\nFixes: #12\nT3-Thread: mcp:launch:e621');
  // Neither a line that git could take for a comment nor one that could start a patch is where the message ends.
  commit('c', 'Repair the list\n\nIt lost a line\n---\n\n#12 has the details');
  assert.equal(message(), 'Repair the list\n\nIt lost a line\n---\n\n#12 has the details\n\nT3-Thread: mcp:launch:e621');
});

test('Codex and Hermes are known by their own session', () => {
  who = { CODEX_THREAD_ID: '01a2-c90d', T3CODE_CLI_PATH: '/bin/t3' };
  commit('a');
  assert.equal(thread(), 'codex 01a2-c90d');
  who = { HERMES_SESSION_ID: 'local-13ba' };
  commit('b');
  assert.equal(thread(), 'hermes local-13ba');
  who = { ...HERE, CODEX_THREAD_ID: '01a2-c90d' }; // Codex, started by Claude in a thread
  commit('c');
  assert.equal(thread(), 'mcp:launch:e621');
});

test('no thread, no line', () => {
  for (const nobody of [{}, { CODEX_THREAD_ID: '01a2-c90d' }, { HERMES_SESSION_ID: 'telegram-7' }]) {
    who = nobody;
    commit('a');
    assert.equal(message(), 'Change a');
  }
});

test('a public project gets none, nor one that does not say what it is', () => {
  who = HERE;
  for (const config of ['{ "kinds": ["node"], "public": true }', '{ "kinds": ["node"] }']) {
    write('gesso.json', config);
    commit('a');
    assert.equal(message(), 'Change a');
  }
  rmSync(join(root, 'gesso.json'));
  commit('a');
  assert.equal(message(), 'Change a');
});

test('amending, and moving a commit from another thread, leave its line as it is', () => {
  who = THERE;
  git('checkout', '-q', '-b', 'work');
  commit('a');
  commit('b');
  who = HERE;
  git('commit', '-q', '--amend', '--no-edit');
  assert.deepEqual([thread(), lines()], ['aaaa-bbbb', 1]);
  git('checkout', '-q', 'main');
  commit('c');
  git('cherry-pick', 'work~1');
  assert.deepEqual([thread(), lines()], ['aaaa-bbbb', 1]);
  git('checkout', '-q', 'work');
  git('rebase', '-q', 'main');
  assert.deepEqual([thread(), lines()], ['aaaa-bbbb', 1]);
});

test('a commit without a thread does not get one by being moved', () => {
  git('checkout', '-q', '-b', 'work');
  commit('a');
  commit('b');
  git('checkout', '-q', 'main');
  who = HERE;
  commit('c');
  git('cherry-pick', 'work~1');
  assert.equal(message(), 'Change a');
  git('checkout', '-q', 'work');
  git('rebase', '-q', 'main');
  assert.equal(message(), 'Change b');
});

test('a merge and a revert are commits of this thread, and two commits squashed into one name it once', () => {
  who = HERE;
  git('checkout', '-q', '-b', 'work');
  commit('a');
  commit('b');
  git('checkout', '-q', 'main');
  commit('c');
  git('merge', '-q', '--no-ff', '--no-edit', 'work');
  assert.deepEqual([thread(), lines()], ['mcp:launch:e621', 1]);
  git('checkout', '-q', 'work');
  git('revert', '--no-edit', 'HEAD');
  assert.deepEqual([thread(), lines()], ['mcp:launch:e621', 1]);
  who = { ...HERE, GIT_SEQUENCE_EDITOR: 'sed -i.old 2s/pick/squash/', GIT_EDITOR: 'true' };
  git('rebase', '-q', '-i', 'main~1');
  assert.match(message('HEAD~1'), /Change a[\s\S]*Change b/);
  assert.deepEqual([thread('HEAD~1'), lines('HEAD~1')], ['mcp:launch:e621', 1]);
});

test('an empty message still calls the commit off', () => {
  who = { ...HERE, GIT_EDITOR: 'true' };
  write('a', 'a\n');
  git('add', 'a');
  for (const args of [['commit'], ['commit', '-m', '']]) assert.match(run(...args).stderr, /empty commit message/);
});
