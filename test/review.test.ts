// The review before main, with a stand-in reviewer that says what each test tells it to.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { loosened } from '../src/change.ts';
import { answer, missing, review } from '../src/review.ts';

const world = mkdtempSync(join(tmpdir(), 'gesso-review-test-'));
process.env.GESSO_STATE = join(world, 'state');
process.env.GESSO_REVIEWER = join(world, 'reviewer');
after(() => rmSync(world, { recursive: true, force: true }));

let root = '';
let name = '';
let made = 0;
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (files: Record<string, string>): string => {
  for (const [file, text] of Object.entries(files)) writeFileSync(join(root, file), text);
  git('add', '.');
  git('commit', '-qm', 'change');
  return git('rev-parse', 'HEAD');
};
const says = (...findings: object[]) => {
  writeFileSync(join(world, 'reviewer'), `#!/bin/sh\ncat > "$1" <<'E'\n${JSON.stringify({ findings })}\nE\n`);
  chmodSync(join(world, 'reviewer'), 0o755);
};
const finding = (blocks: boolean) => ({ file: 'a.js:1', problem: 'it deletes the wrong file', why: 'his note is gone', blocks });
const main = () => git('rev-parse', 'main');
const base = () => git('merge-base', 'main', 'HEAD');
const problem = () => missing(root, name, base(), git('rev-parse', 'HEAD'));
const read = () => review(root, name, base(), git('rev-parse', 'HEAD'));
const lines = (count: number) => Array.from({ length: count }, (_, i) => `go(${i});`).join('\n') + '\n';

beforeEach(() => {
  made += 1;
  name = `p${made}`;
  root = join(world, name);
  mkdirSync(root);
  git('init', '-q', '-b', 'main');
  commit({ 'a.js': 'go();\n', 'other.js': 'go();\n', 'gesso.json': '{}', 'a.test.js': 'test();\n' });
  git('checkout', '-q', '-b', 'work');
});

test('code needs a review, prose does not', () => {
  commit({ 'README.md': 'words\n' });
  assert.equal(problem(), null);
  commit({ 'a.js': 'stop();\n' });
  assert.match(problem() ?? '', /No fresh agent/);
  says();
  read();
  assert.equal(problem(), null);
});

test('a review survives a rebase, and not new code', () => {
  commit({ 'a.js': 'stop();\n' });
  says();
  read();
  git('checkout', '-q', 'main');
  commit({ 'other.js': 'wait();\n' });
  git('checkout', '-q', 'work');
  git('rebase', '-q', 'main');
  assert.equal(problem(), null);
  assert.notEqual(main(), git('rev-parse', 'HEAD'));
  commit({ 'b.js': 'more();\n' });
  assert.match(problem() ?? '', /No fresh agent/);
});

test('a blocking finding waits for an answer, another one does not', () => {
  commit({ 'a.js': 'stop();\n' });
  says(finding(false), finding(true));
  read();
  assert.match(problem() ?? '', /1 blocking.*\n2\. a\.js:1/);
  assert.throws(() => answer(name, 2, 'ok'), /Say what/);
  assert.throws(() => answer(name, 3, 'a long enough answer'), /no finding 3/);
  answer(name, 2, 'It only ever sees the temp folder.');
  assert.equal(problem(), null);
});

test('a small fix after the review needs no second round, a large one does', () => {
  commit({ 'a.js': lines(400) });
  says(finding(true));
  read();
  commit({ 'a.js': `check();\n${lines(400)}`, 'b.js': 'help();\n' });
  answer(name, 1, 'It checks the path first now.');
  assert.equal(problem(), null);
  commit({ 'b.js': lines(151) });
  assert.match(problem() ?? '', /No fresh agent/);
});

test('a fix that silences a rule or skips a test is read again', () => {
  commit({ 'a.js': 'stop();\n' });
  says(finding(true));
  read();
  answer(name, 1, 'Fixed in the next commit.');
  commit({ 'a.js': '// eslint-disable-next-line no-undef -- fine\nstop();\n' });
  assert.match(problem() ?? '', /No fresh agent/);
});

test('a reviewer that crashes or answers nonsense is no review', () => {
  commit({ 'a.js': 'stop();\n' });
  writeFileSync(join(world, 'reviewer'), '#!/bin/sh\necho out of quota >&2\nexit 1\n');
  assert.throws(read, /counts as not reviewed[\s\S]*out of quota/);
  writeFileSync(join(world, 'reviewer'), '#!/bin/sh\necho "{}" > "$1"\n');
  assert.throws(read, /no list of findings/);
  assert.match(problem() ?? '', /No fresh agent/);
});

test('what makes the checks weaker is listed for the reviewer', () => {
  git('rm', '-q', 'a.test.js');
  commit({ 'gesso.json': '{ "kinds": [] }', 'b.test.js': "test.skip('later');\n", 'eslint-suppressions.json': '{ "a.js": { "eqeqeq": { "count": 2 } } }' });
  const found = loosened(root, base(), git('rev-parse', 'HEAD')).join('\n');
  for (const expected of [/gesso\.json was changed/, /a\.test\.js was deleted/, /b\.test\.js: 1 new test/, /eqeqeq went from 0 to 2/]) assert.match(found, expected);
});
