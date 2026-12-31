// The review before main, with a stand-in reviewer that says what each test tells it to.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { loosened } from '../src/change.ts';
import { answer, describe, missing, review, everyReviewOf, reviewsOf, type Review } from '../src/review.ts';

const world = mkdtempSync(join(tmpdir(), 'gesso-review-test-'));
process.env.GESSO_STATE = join(world, 'state');
process.env.GESSO_REVIEWER = join(world, 'reviewer');
after(() => rmSync(world, { recursive: true, force: true }));

let root = '';
let name = '';
let made = 0;
let commits = 0;
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (files: Record<string, string>): string => {
  for (const [file, text] of Object.entries(files)) writeFileSync(join(root, file), text);
  git('add', '.');
  commits += 1;
  git('commit', '-qm', 'change', `--date=${1_800_000_000 + commits} +0000`);
  return git('rev-parse', 'HEAD');
};
const reviewer = (script: string) => {
  writeFileSync(join(world, 'reviewer'), `#!/bin/sh\n${script}\n`);
  chmodSync(join(world, 'reviewer'), 0o755);
};
const says = (...findings: object[]) => {
  const text = JSON.stringify({ proof: 'PROOF', findings });
  reviewer(`proof=$(git tag -l --format='%(contents:subject)' review-proof)\nsed "s/PROOF/$proof/" > "$1" <<'E'\n${text}\nE`);
};
const finding = (blocks: boolean) => ({ file: 'a.js:1', problem: 'it deletes the wrong file', why: 'his note is gone', blocks });
const main = () => git('rev-parse', 'main');
const base = () => git('merge-base', 'main', 'HEAD');
const problem = () => missing(root, name, base(), git('rev-parse', 'HEAD'));
const read = () => review(root, name, base(), git('rev-parse', 'HEAD'));
const say = (number: number, text: string) => answer(root, name, base(), git('rev-parse', 'HEAD'), number, text);
const ship = () => { git('checkout', '-q', 'main'); git('merge', '-q', '--ff-only', 'work'); git('checkout', '-q', 'work'); };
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
  assert.throws(() => say(2, 'ok'), /Say what/);
  assert.throws(() => say(3, 'a long enough answer'), /no finding 3/);
  say(2, 'It only ever sees the temp folder.');
  assert.equal(problem(), null);
});

test('a small fix after the review needs no second round, a large one does', () => {
  commit({ 'a.js': lines(400) });
  says(finding(true));
  read();
  commit({ 'a.js': `check();\n${lines(400)}`, 'b.js': 'help();\n' });
  say(1, 'It checks the path first now.');
  assert.equal(problem(), null);
  commit({ 'b.js': lines(151) });
  assert.match(problem() ?? '', /No fresh agent/);
});

test('a fix that silences a rule or skips a test is read again', () => {
  commit({ 'a.js': 'stop();\n' });
  says(finding(true));
  read();
  say(1, 'Fixed in the next commit.');
  commit({ 'a.js': '// eslint-disable-next-line no-undef -- fine\nstop();\n' });
  assert.match(problem() ?? '', /No fresh agent/);
});

test('a reviewer that crashes or answers nonsense is no review', () => {
  commit({ 'a.js': 'stop();\n' });
  reviewer('echo out of quota >&2\nexit 1');
  assert.throws(read, /counts as not reviewed[\s\S]*out of quota/);
  reviewer('echo "{}" > "$1"');
  assert.throws(read, /no list of findings/);
  assert.match(problem() ?? '', /No fresh agent/);
});

test('what makes the checks weaker is listed for the reviewer', () => {
  git('rm', '-q', 'a.test.js');
  commit({ 'gesso.json': '{ "kinds": [] }', 'b.test.js': "test.skip('later');\n", 'eslint-suppressions.json': '{ "a.js": { "eqeqeq": { "count": 2 } } }' });
  const found = loosened(root, base(), git('rev-parse', 'HEAD')).join('\n');
  for (const expected of [/gesso\.json was changed/, /a\.test\.js was deleted/, /b\.test\.js: 1 new test/, /eqeqeq went from 0 to 2/]) assert.match(found, expected);
});

test('a deleted test.mjs or test.ts held tests, and latest.ts did not', () => {
  commit({ 'test.mjs': 'one();\n', 'test.ts': 'two();\n', 'latest.ts': 'three();\n' });
  const with3 = git('rev-parse', 'HEAD');
  git('rm', '-q', 'test.mjs', 'test.ts', 'latest.ts');
  commit({ 'a.js': 'stop();\n' });
  assert.deepEqual(loosened(root, with3, git('rev-parse', 'HEAD')), ['test.mjs was deleted: it holds tests', 'test.ts was deleted: it holds tests']);
});

// The first review of the review found the next five.
test('after a push the review is spent: an unrelated small change is not a fix', () => {
  commit({ 'a.js': 'stop();\n' });
  says(finding(false));
  read();
  assert.equal(problem(), null);
  ship();
  commit({ 'pay.js': 'pay();\n' });
  assert.match(problem() ?? '', /No fresh agent/);
});

test("another agent's review in the same project is not yours", () => {
  commit({ 'a.js': 'stop();\n' });
  says(finding(true));
  read();
  git('checkout', '-q', '-b', 'second', 'main');
  commit({ 'other.js': 'wait();\n' });
  assert.match(problem() ?? '', /No fresh agent/);
  says({ ...finding(true), problem: 'it waits forever' });
  read();
  git('checkout', '-q', 'work');
  say(1, 'It checks the path first now.');
  assert.equal(problem(), null);
  git('checkout', '-q', 'second');
  assert.match(problem() ?? '', /it waits forever/);
});

test('a second edit to what decides the checks is read again', () => {
  commit({ 'gesso.json': '{ "atLeast": 12 }', 'a.js': 'stop();\n' });
  says(finding(false));
  read();
  commit({ 'gesso.json': '{ "atLeast": 1 }' });
  assert.match(problem() ?? '', /No fresh agent/);
});

test('a name with an accent is a name: prose stays prose, and code is read', () => {
  commit({ 'niño.md': 'words\n' });
  assert.equal(problem(), null);
  commit({ 'niño.js': 'go();\n' });
  says();
  read();
  commit({ 'niño.js': 'stop();\n' });
  assert.match(problem() ?? '', /No fresh agent/);
});

test('a fix still counts after a rebase', () => {
  commit({ 'a.js': 'stop();\n', 'b.js': 'help();\n' });
  says(finding(true));
  read();
  commit({ 'a.js': 'check(); stop();\n' });
  say(1, 'It checks the path first now.');
  git('checkout', '-q', 'main');
  commit({ 'other.js': 'wait();\n' });
  git('checkout', '-q', 'work');
  git('rebase', '-q', 'main');
  assert.equal(problem(), null);
});

test('a reviewer that could not read the repository is no review', () => {
  commit({ 'a.js': 'stop();\n' });
  reviewer('echo \'{ "proof": "", "findings": [] }\' > "$1"');
  assert.throws(read, /could not read the repository/);
  assert.match(problem() ?? '', /No fresh agent/);
});

test('leaving out what the review read is a change too', () => {
  commit({ 'a.js': 'stop();\n', 'b.test.js': lines(200) });
  says();
  read();
  git('rm', '-q', 'b.test.js');
  commit({ 'c.md': 'words\n' });
  assert.match(problem() ?? '', /No fresh agent/);
});

test('sharing one identical file with reviewed work is not being that work', () => {
  commit({ 'package.json': '{ "version": "2" }', 'a.js': 'stop();\n' });
  says(finding(false));
  read();
  git('checkout', '-q', '-b', 'second', 'main');
  commit({ 'package.json': '{ "version": "2" }', 'other.js': 'wait();\n' });
  assert.match(problem() ?? '', /No fresh agent/);
});

test('swapping one skipped test for another is read again', () => {
  commit({ 'b.test.js': "test.skip('needs a browser');\n" });
  says(finding(false));
  read();
  commit({ 'b.test.js': "test.skip('fails since today');\n" });
  assert.match(problem() ?? '', /No fresh agent/);
});

test('asking for more tests is no weakening, asking for fewer is', () => {
  const config = (atLeast: number) => ({ 'gesso.json': JSON.stringify({ kinds: ['node'], tests: [{ name: 'tests', run: 'x', atLeast }] }) });
  git('checkout', '-q', 'main');
  commit(config(10));
  git('checkout', '-q', '-B', 'work');
  commit(config(12));
  assert.deepEqual(loosened(root, base(), git('rev-parse', 'HEAD')), []);
  commit(config(9));
  assert.deepEqual(loosened(root, base(), git('rev-parse', 'HEAD')), ['gesso.json: "tests" asks for 9 tests, it was 10']);
});

test('a fix may bring a test, and raise the count with it', () => {
  const config = (kinds: string[], atLeast: number) => ({ 'gesso.json': JSON.stringify({ kinds, tests: [{ name: 'tests', run: 'x', atLeast }] }) });
  git('checkout', '-q', 'main');
  commit(config(['node'], 10));
  git('checkout', '-q', '-B', 'work');
  commit({ ...config(['node', 'python'], 10), 'a.js': 'stop();\n' });
  says(finding(false));
  read();
  commit({ ...config(['node', 'python'], 11), 'a.test.js': 'test(); test();\n' });
  assert.equal(problem(), null);
  commit(config(['vue'], 11));
  assert.match(problem() ?? '', /No fresh agent/);
});

test('the same lines again after the push are new work', () => {
  commit({ 'a.js': 'const one = () => {\n  return false;\n};\n\n\n\n\n\nconst two = () => {\n  return false;\n};\n' });
  says();
  read();
  ship();
  commit({ 'a.js': 'const one = () => {\n  return true;\n};\n\n\n\n\n\nconst two = () => {\n  return false;\n};\n' });
  read();
  ship();
  commit({ 'a.js': 'const one = () => {\n  return true;\n};\n\n\n\n\n\nconst two = () => {\n  return true;\n};\n' });
  assert.match(problem() ?? '', /No fresh agent/);
});

test('a test script that changed is pointed out, a new script is not', () => {
  git('checkout', '-q', 'main');
  commit({ 'package.json': '{ "scripts": { "test": "node --test" } }' });
  git('checkout', '-q', '-B', 'work');
  commit({ 'package.json': '{ "scripts": { "test": "node --test one.test.js", "start": "node ." } }' });
  assert.deepEqual(loosened(root, base(), git('rev-parse', 'HEAD')), ['package.json: the script "test" is now node --test one.test.js']);
});

test('every way to skip a test is seen', () => {
  const ways = ["it.skipIf(slow)('x')", "test('x', {skip:true})", '@unittest.skip("later")', '@pytest.mark.skipif(True)', "describe.only('x')"];
  commit({ 'b.test.js': `${ways.join('\n')}\n` });
  assert.match(loosened(root, base(), git('rev-parse', 'HEAD')).join(), /5 new test/);
});

test('a built file counts when its source did not change', () => {
  mkdirSync(join(root, 'dist'));
  commit({ 'dist/a.js': 'stop();\n' });
  assert.match(problem() ?? '', /No fresh agent/);
});

test('a second review replaces the first: what it found nothing in is not fixed any further', () => {
  commit({ 'a.js': 'stop();\n' });
  says(finding(false));
  read();
  commit({ 'a.js': 'check(); stop();\n' });
  says();
  read();
  commit({ 'b.js': 'more();\n' });
  assert.match(problem() ?? '', /No fresh agent/);
});

const cli = (...args: string[]): string => execFileSync(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), ...args], { cwd: root, encoding: 'utf8' });

// One piece of work took ten reviews, for fixes of 4 to 38 lines (31 Dec 2026).
test('gesso review makes no second one after a small fix, unless it is told to', () => {
  git('update-ref', 'refs/remotes/origin/main', 'main');
  commit({ 'a.js': 'stop();\n' });
  says(finding(false));
  assert.match(cli('review'), /1 findings, 0 blocking/);
  commit({ 'a.js': 'check(); stop();\n' });
  reviewer('echo it was asked again >&2\nexit 1');
  assert.match(cli('review'), /the wrong file[\s\S]*No new review was made/);
  says();
  assert.match(cli('review', '--again'), /0 findings/);
  assert.equal(everyReviewOf(name).length, 2);
  says(finding(false));
  assert.match(cli('review', '--again'), /1 findings/);
  assert.equal(everyReviewOf(name).length, 3, 'the one before stays, though it read the same commit');
  assert.equal(reviewsOf(name).length, 2, 'and decides nothing');
  commit({ 'a.js': lines(200) });
  says(finding(true));
  assert.match(cli('review'), /1 blocking/);
});

test('a review ends with what it asks for: an answer to what blocks, and nothing for the rest', () => {
  commit({ 'a.js': 'stop();\n' });
  const end = (...findings: object[]): string => {
    says(...findings);
    return describe(read() as Review);
  };
  assert.match(end(finding(true), finding(false)), /a fixed one too \(1 open\)[\s\S]*needs no answer[\s\S]*need no new review/);
  assert.match(end(finding(false)), /Nothing holds this back[\s\S]*needs no answer/);
  assert.doesNotMatch(end(finding(true)), /doesn't block/);
  assert.match(end(), /can go to main as it is/);
  says(finding(true));
  read();
  say(1, 'It only ever sees the temp folder.');
  git('update-ref', 'refs/remotes/origin/main', 'main');
  assert.match(cli('review'), /Answered: It only[\s\S]*Nothing holds this back/);
});

test('a small change that was taken back leaves nothing to review', () => {
  git('update-ref', 'refs/remotes/origin/main', 'main');
  commit({ 'a.js': 'stop();\n' });
  says(finding(true));
  assert.match(cli('review'), /1 blocking/);
  commit({ 'a.js': 'go();\n' });
  assert.match(cli('review'), /Nothing to review/);
});

// Found by a second reading (31 Dec 2026): stopped between the two, or with a clock set back, the old one could come first.
test('a review that was set aside never speaks for the push again', () => {
  commit({ 'a.js': 'stop();\n' });
  says();
  read();
  const [first] = reviewsOf(name) as [Review];
  says(finding(true));
  read();
  const kept = join(world, 'state/reviews', name);
  const old = join(kept, readdirSync(kept).find((file) => file.includes('-until-')) ?? 'none');
  assert.deepEqual(JSON.parse(readFileSync(old, 'utf8')), first, 'kept as it was');
  writeFileSync(old, JSON.stringify({ ...first, at: '2099-01-01T00:00:00.000Z' }));
  assert.match(problem() ?? '', /1 blocking/);
  rmSync(join(kept, `${first.sha}.json`));
  assert.match(problem() ?? '', /No fresh agent/, 'stopped before the new one was saved');
});
