// The line that says which conversation a commit comes from, with real commits: git decides when it calls the hook.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  // The third was taken for private until 0.6.1: "public": false stood somewhere in the file.
  for (const config of ['{ "kinds": ["node"], "public": true }', '{ "kinds": ["node"] }', '{ "public": true, "steps": [{ "public": false }] }', '{ "public": false']) {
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

// Until 0.6.1 the commit got the thread that amended it.
test('a message taken from another commit brings its own thread, or none', () => {
  commit('a');
  who = HERE;
  git('commit', '-q', '--amend', '--no-edit');
  assert.equal(message(), 'Change a');
  git('commit', '-q', '--allow-empty', '-C', 'HEAD');
  assert.equal(message(), 'Change a');
  // git doesn't tell a hook that -m amends: it is a new message, written here.
  git('commit', '-q', '--amend', '--allow-empty', '-m', 'Change a again');
  assert.equal(message(), 'Change a again\n\nT3-Thread: mcp:launch:e621');
});

test('a merge and a revert are commits of this thread', () => {
  who = HERE;
  git('checkout', '-q', '-b', 'work');
  commit('a');
  git('checkout', '-q', 'main');
  commit('c');
  git('merge', '-q', '--no-ff', '--no-edit', 'work');
  assert.deepEqual([message(), lines()], ["Merge branch 'work'\n\nT3-Thread: mcp:launch:e621", 1]);
  git('checkout', '-q', 'work');
  git('revert', '--no-edit', 'HEAD');
  assert.deepEqual([thread(), lines()], ['mcp:launch:e621', 1]);
  // Through an editor, with git's hints below, what it says stays above them.
  who = { ...HERE, GIT_EDITOR: 'true' };
  git('checkout', '-q', 'main');
  commit('d');
  git('-c', 'commit.cleanup=scissors', 'merge', '-q', '--no-ff', 'work');
  assert.deepEqual([message(), lines()], ["Merge branch 'work'\n\nT3-Thread: mcp:launch:e621", 1]);
});

test('squashed commits keep the line of each, because both conversations are true', () => {
  git('checkout', '-q', '-b', 'work');
  who = THERE;
  commit('a');
  who = HERE;
  commit('b');
  who = { ...HERE, GIT_SEQUENCE_EDITOR: 'sed -i.old 2s/pick/squash/', GIT_EDITOR: 'true' };
  git('rebase', '-q', '-i', 'main');
  assert.equal(message(), 'Change a\n\nT3-Thread: aaaa-bbbb\n\nChange b\n\nT3-Thread: mcp:launch:e621');
  who = HERE;
  git('checkout', '-q', 'main');
  git('merge', '-q', '--squash', 'work');
  git('commit', '-q', '--no-edit');
  assert.equal(thread(), 'mcp:launch:e621');
});

test('an empty message still calls the commit off, and so does one that is all comments', () => {
  who = { ...HERE, GIT_EDITOR: 'true' };
  write('a', 'a\n');
  git('add', 'a');
  // Until 0.6.1 the third made a commit that held only the thread's line.
  for (const args of [['-m', ''], [], ['--cleanup=strip', '-m', '# cancel'], ['-s', '-m', '']]) {
    assert.match(run('commit', ...args).stderr, /empty commit message/, args.join(' '));
  }
});

// The hook by itself, on bytes: git tidies a message afterwards, which would hide what the hook did to it.
const hook = (text: string, env: Record<string, string> = { GIT_EDITOR: ':' }): string => {
  const file = join(root, '.git/MESSAGE');
  writeFileSync(file, text, 'latin1');
  const { status, stderr } = spawnSync('sh', [join(hooks, 'prepare-commit-msg'), file, 'message'], { cwd: root, encoding: 'utf8', env: { ...plain, ...HERE, ...env } });
  assert.deepEqual([status, stderr], [0, '']);
  return readFileSync(file, 'latin1');
};
const bytes = (text: string): string => Buffer.from(text).toString('latin1');
const ADDED = /(?:\r?\n){1,2}T3-Thread: mcp:launch:e621/;

test('every other byte of the message stays as it was', () => {
  const line = 'T3-Thread: mcp:launch:e621';
  const cases: [before: string, after: string][] = [
    // 31 Dec 2026: this became "https: //example.org/123".
    ['Release\n\nhttps://example.org/123\n', `Release\n\nhttps://example.org/123\n\n${line}\n`],
    ['Release\n\nFixes: #12\nhttps://example.org/123\n', `Release\n\nFixes: #12\nhttps://example.org/123\n${line}\n`],
    ['Move it\n\nFrom :   here\nTo:there\n  and on\n', `Move it\n\nFrom :   here\nTo:there\n  and on\n${line}\n`],
    ['Fix: the title is no trailer\n', `Fix: the title is no trailer\n\n${line}\n`],
    ['Title\n\nSome text\nSigned-off-by: A <a@a>\n', `Title\n\nSome text\nSigned-off-by: A <a@a>\n${line}\n`],
    ['Title\n\nSome text\nNote: more\n', `Title\n\nSome text\nNote: more\n\n${line}\n`],
    ['Title  \n\n#12 has the details\n# and more', `Title  \n\n#12 has the details\n# and more\n\n${line}`],
    ['\n\n  Title\n\n\n\n', `\n\n  Title\n\n${line}\n\n\n\n`],
    ['Title\r\n\r\nFixes: #12\r\n', `Title\r\n\r\nFixes: #12\r\n${line}\r\n`],
    ['Title\r\n\r\nText\r\n\r\n', `Title\r\n\r\nText\r\n\r\n${line}\r\n\r\n`],
    ['#11 Fix the range', `#11 Fix the range\n\n${line}`],
    ['Título à\n\nСсылка: 链接 🧵\n', `Título à\n\nСсылка: 链接 🧵\n\n${line}\n`],
  ];
  for (const [before, after] of cases) assert.equal(hook(bytes(before)), bytes(after));
  assert.equal(hook('caf\xe9, not UTF-8'), `caf\xe9, not UTF-8\n\n${line}`);
  for (const same of ['# only\n# comments\n', '\n \n', '', `Mine\n\n${line}\n`, 'Theirs\n\nT3-Thread: aaaa\n\nmore\n']) assert.equal(hook(same), same);
});

test("in an editor, the line goes above git's hints", () => {
  const editor = { GIT_EDITOR: 'vi' };
  const line = 'T3-Thread: mcp:launch:e621';
  assert.equal(hook('Merge\n\nFixes: #1\n\n# Lines starting\n# with a hash\n', editor), `Merge\n\nFixes: #1\n${line}\n\n# Lines starting\n# with a hash\n`);
  const cut = '# ------------------------ >8 ------------------------\n# Do not touch\ndiff --git a/x b/x\n+T3-Thread: aaaa\n';
  assert.equal(hook(`Merge\n${cut}`, editor), `Merge\n\n${line}\n${cut}`);
  git('config', 'core.commentChar', ';');
  assert.equal(hook('Merge\n\n#12\n; a hint\n', editor), `Merge\n\n#12\n\n${line}\n; a hint\n`);
});

// Made of the pieces that went wrong or could. GESSO_MESSAGES=5000 tries more of them.
test('made-up messages: nothing changes but the added line', () => {
  const pieces = ['Title', 'Fix: a thing', 'https://example.org/1', 'Key : value', 'Key:value  ', 'Fixes: #12', '  indented', '\ttab', '# comment', '#12', '', '', ' ', '---', '-- ', 'Signed-off-by: A <a@a>',
    '(cherry picked from commit abc)', 'Conflicts:', '日本語: はい', 'مرحبا', 'e\u0301 \u00a0', '\u2028', '🧵', '# ------------------------ >8 ------------------------', 'diff --git a b', 'T3-Threads: no', '%s $(x) `y` \\n', `it's "quoted"`];
  let seed = 20_261_231;
  const random = (below: number): number => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((seed / 2_147_483_648) * below);
  };
  let named = 0;
  for (let round = 0; round < Number(process.env.GESSO_MESSAGES ?? 60); round += 1) {
    const ends = [['\n'], ['\r\n'], ['\n', '\r\n']][random(3)] ?? [];
    const text = Array.from({ length: 1 + random(9) }, () => `${pieces[random(pieces.length)]}${ends[random(ends.length)]}`).join('');
    const before = bytes(random(4) ? text : text.trimEnd());
    const after = hook(before, { GIT_EDITOR: random(2) ? ':' : 'vi' });
    if (after === before) continue;
    named += 1;
    assert.equal(after.replace(ADDED, ''), before, JSON.stringify(text));
  }
  assert.ok(named > 0);
});
