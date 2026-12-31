// Real repositories: a bare remote, a clone, and pushes checked the way the hook does it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { checkLanguage, checkPush, parsePushes } from '../src/push.ts';
import { describe, review } from '../src/review.ts';

const world = mkdtempSync(join(tmpdir(), 'gesso-test-'));
process.env.GESSO_STATE = join(world, 'state');
after(() => rmSync(world, { recursive: true, force: true }));

const sources = join(import.meta.dirname, '../src');
const CLEAN = 'export const same = (a, b) => a === b;\n';
const BROKEN = 'export const same = (a, b) => a == b;\n';
let root = '';
let made = 0;
let commits = 0;

const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (file: string, text: string) => writeFileSync(join(root, file), text, { mode: file.startsWith('.githooks/') ? 0o755 : 0o644 });
const commit = (files: Record<string, string>): string => {
  for (const [file, text] of Object.entries(files)) write(file, text);
  git('add', '.');
  commits += 1;
  git('commit', '-qm', 'change', `--date=${1_800_000_000 + commits} +0000`);
  return git('rev-parse', 'HEAD');
};
// To a branch: what main asks for on top is in review.test.ts.
const push = (sha: string) => checkPush(root, root, { sha, ref: 'refs/heads/work' });
const pushMain = (sha: string) => checkPush(root, root, { sha, ref: 'refs/heads/main' });
const hook = readFileSync(join(import.meta.dirname, '../hooks/pre-push'), 'utf8');
const project = (pin: string) => ({
  '.githooks/pre-push': hook,
  '.githooks/prepare-commit-msg': readFileSync(join(import.meta.dirname, '../hooks/prepare-commit-msg'), 'utf8'),
  '.githooks/switch-on': readFileSync(join(import.meta.dirname, '../hooks/switch-on'), 'utf8'),
  'gesso.json': '{ "kinds": ["node"], "ships": "main" }',
  'eslint.config.js': `import { lint } from '${sources}/lint.ts';\nexport default lint(import.meta.dirname);\n`,
  'package.json': JSON.stringify({ name: 'p', type: 'module', devDependencies: { gesso: pin } }),
});
const recorded = (count: number) => JSON.stringify({ 'a.js': { eqeqeq: { count } } });

beforeEach(() => {
  made += 1;
  root = join(world, `project-${made}`);
  mkdirSync(join(root, '.githooks'), { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', `${root}.git`]);
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', `${root}.git`);
  commit({ ...project('v1'), 'a.js': CLEAN });
  git('push', '-q', 'origin', 'main');
});

test('a clean commit goes through, a broken one is stopped and says why', async () => {
  assert.equal((await push(git('rev-parse', 'HEAD'))).ok, true);
  const verdict = await push(commit({ 'a.js': BROKEN }));
  assert.equal(verdict.ok, false);
  assert.match(verdict.text, /eqeqeq/);
});

test('an uncommitted fix does not hide a broken commit', async () => {
  const sha = commit({ 'a.js': BROKEN });
  write('a.js', CLEAN);
  assert.equal((await push(sha)).ok, false);
});

test("somebody else's broken edit does not stop a clean commit", async () => {
  const sha = git('rev-parse', 'HEAD');
  write('a.js', BROKEN);
  assert.equal((await push(sha)).ok, true);
});

test('recording a new mistake in the baseline is stopped, unless a new gesso version found it', async () => {
  const hidden = commit({ 'a.js': BROKEN, 'eslint-suppressions.json': recorded(1) });
  const verdict = await push(hidden);
  assert.equal(verdict.ok, false);
  assert.match(verdict.text, /0 before, 1 now/);
  assert.equal((await push(commit(project('v2')))).ok, true);
});

test('a commit from before the project joined is let through, and says nothing was checked', async () => {
  git('rm', '-q', 'gesso.json');
  const verdict = await push(commit({ 'a.js': BROKEN }));
  assert.equal(verdict.ok, true);
  assert.match(verdict.text, /NOTHING was checked/);
});

test('a broken gesso.json stops the push', async () => {
  await assert.rejects(push(commit({ 'gesso.json': '{ "kind": ["node"] }' })), /unknown kind/);
});

test('deleted branches and tags are not checked', () => {
  const zeros = '0'.repeat(40);
  assert.deepEqual(parsePushes(`(delete) ${zeros} refs/heads/old ${'a'.repeat(40)}\nrefs/tags/v1 ${'b'.repeat(40)} refs/tags/v1 ${zeros}\n`), []);
});

test('main also asks for a review, and leaving gesso does not get around it', async () => {
  const verdict = await pushMain(commit({ 'a.js': `${CLEAN}export const more = 1;\n` }));
  assert.equal(verdict.ok, false);
  assert.match(verdict.text, /No fresh agent/);
  git('rm', '-q', 'gesso.json');
  const leaving = await pushMain(commit({ 'a.js': BROKEN }));
  assert.equal(leaving.ok, false);
  assert.match(leaving.text, /removes gesso\.json/);
});

test('without a possible review a push goes through when it says why', async () => {
  process.env.GESSO_NO_REVIEW = 'every model is out of quota';
  try {
    assert.equal((await pushMain(commit({ 'a.js': `${CLEAN}export const more = 1;\n` }))).ok, true);
  } finally {
    delete process.env.GESSO_NO_REVIEW;
  }
});

test('another clone already pushed the reviewed work, and this one has not fetched: the review is used up', async () => {
  const reviewer = join(world, 'reviewer');
  const base = git('rev-parse', 'HEAD');
  const sha = commit({ 'a.js': `${CLEAN}export const more = 1;\n` });
  const found = '{ "proof": "PROOF", "findings": [{ "file": "a.js:1", "problem": "p", "why": "w", "blocks": false }] }';
  writeFileSync(reviewer, `#!/bin/sh\nproof=$(git tag -l --format='%(contents:subject)' review-proof)\necho '${found}' | sed "s/PROOF/$proof/" > "$1"\n`, { mode: 0o755 });
  process.env.GESSO_REVIEWER = reviewer;
  review(root, `project-${made}`, base, sha);
  const next = commit({ 'b.ts': 'export const other = 1;\n' });
  assert.equal((await pushMain(next)).ok, true);
  const verdict = await checkPush(root, root, { sha: next, ref: 'refs/heads/main', remote: sha });
  assert.match(verdict.text, /No fresh agent/);
});

test('a hook from another version is pointed out', async () => {
  const verdict = await push(commit({ '.githooks/pre-push': '#!/bin/sh\nexit 0\n' }));
  assert.equal(verdict.ok, false);
  assert.match(verdict.text, /pnpm gesso fix/);
});

test('new code is TypeScript, unless the file says why it can not be', () => {
  const base = git('rev-parse', 'HEAD');
  const added = (files: Record<string, string>) => checkLanguage(root, base, commit(files));
  assert.equal(added({ 'a.js': `${CLEAN}export const more = 1;\n`, 'vite.config.js': '\n', 'new.ts': '\n' }).ok, true);
  git('mv', 'a.js', 'moved.js');
  assert.equal(added({}).ok, true);
  assert.equal(added({ 'plugin.js': '// gesso: js -- Obsidian loads plugins as plain JavaScript\n' }).ok, true);
  assert.match(added({ 'tool.mjs': '\n' }).output, /^tool\.mjs is new JavaScript/);
});

test('a push waits for the quick steps, and leaves the others to the full check', async () => {
  const steps = [{ name: 'size', run: 'exit 1', quick: true }, { name: 'slow', run: 'exit 1' }];
  const config = JSON.parse(readFileSync(join(root, 'gesso.json'), 'utf8')) as object;
  const verdict = await push(commit({ 'gesso.json': JSON.stringify({ ...config, steps }) }));
  assert.equal(verdict.ok, false);
  assert.match(verdict.text, /size FAILED/);
  assert.doesNotMatch(verdict.text, /slow/);
});

test('a step that calls pnpm leaves the borrowed packages alone', async () => {
  // CI: without a terminal pnpm stops and asks, in CI it goes ahead. What it installed last is in its state file.
  const state = 'node_modules/.pnpm-workspace-state-v1.json';
  const steps = [{ name: 'hello', run: 'CI=true pnpm run hello', quick: true }];
  mkdirSync(join(root, 'apps/web'), { recursive: true });
  mkdirSync(join(root, 'apps/kit'));
  write('.gitignore', 'node_modules\n');
  write('package.json', JSON.stringify({ name: 'p', type: 'module', packageManager: 'pnpm@11.11.0', scripts: { hello: 'echo hello' } }));
  write('pnpm-workspace.yaml', 'packages: [apps/*]\n');
  write('apps/kit/package.json', '{ "name": "kit", "version": "1.0.0" }');
  write('apps/web/package.json', '{ "name": "web", "dependencies": { "kit": "workspace:*" } }');
  execFileSync('pnpm', ['install'], { cwd: root, stdio: 'pipe' });
  const before = readFileSync(join(root, state), 'utf8');
  const verdict = await push(commit({ 'gesso.json': JSON.stringify({ kinds: ['node'], ships: 'main', steps }) }));
  assert.equal(verdict.ok, true, verdict.text);
  assert.equal(readFileSync(join(root, state), 'utf8'), before);
});

test('a push that changes the named files prints the reminder and is not stopped by it', async () => {
  const reminders = [{ files: ['prompts/**', 'voice.md'], say: 'Run the paid tests of her voice.' }, { files: ['db.sql'], say: 'Try it on a copy.' }];
  mkdirSync(join(root, 'prompts/night'), { recursive: true });
  const base = commit({ 'gesso.json': JSON.stringify({ kinds: ['node'], ships: 'main', reminders }), 'prompts/night/dream.txt': 'one\n', 'voice.md': 'one\n' });
  git('push', '-q', 'origin', 'HEAD:main');
  const verdict = await push(commit({ 'prompts/night/dream.txt': 'two\n', 'voice.md': 'two\n' }));
  assert.equal(verdict.ok, true, verdict.text);
  assert.match(verdict.text, /\nReminder \(prompts\/night\/dream\.txt and 1 more changed\): Run the paid tests of her voice\.$/);
  assert.doesNotMatch(verdict.text, /copy/);

  // The branch is on GitHub up to here: the next push only speaks of what it adds.
  const pushed = git('rev-parse', 'HEAD');
  const later = commit({ 'other.md': 'text\n' });
  assert.doesNotMatch((await checkPush(root, root, { sha: later, ref: 'refs/heads/work', remote: pushed })).text, /Reminder/);
  assert.match((await checkPush(root, root, { sha: later, ref: 'refs/heads/work', remote: '0'.repeat(40) })).text, /Reminder/);

  // Nor does it speak of what a merge brings in from main.
  git('checkout', '-q', '--detach', base);
  commit({ 'voice.md': 'from somebody else\n' });
  git('push', '-q', 'origin', 'HEAD:main');
  git('checkout', '-q', '--detach', base);
  const mine = commit({ 'other.md': 'mine\n' });
  git('merge', '-q', '-m', 'merge', 'origin/main');
  assert.doesNotMatch((await checkPush(root, root, { sha: git('rev-parse', 'HEAD'), ref: 'refs/heads/work', remote: mine })).text, /Reminder/);

  // A named file that goes away is a change too, and a push that is stopped still says why at the end.
  git('checkout', '-q', '--detach', base);
  git('rm', '-q', 'voice.md');
  const stopped = await push(commit({ 'a.js': BROKEN }));
  assert.equal(stopped.ok, false);
  assert.match(stopped.text, /Reminder \(voice\.md changed\).*\nNot pushed\./);
});

test('a project that does not say how it ships is stopped', async () => {
  await assert.rejects(push(commit({ 'gesso.json': '{ "kinds": ["node"] }' })), /ships must say how a change reaches main/);
});

test('a project that ships through pull requests: main is closed to a push, whatever the push says about it', async () => {
  const rules = (ships: string) => ({ 'gesso.json': JSON.stringify({ kinds: ['node'], ships }) });
  // Main doesn't say yet: the push that brings the rule already meets it.
  commit({ 'gesso.json': '{ "kinds": ["node"] }' });
  git('push', '-q', 'origin', 'HEAD:main');
  const joining = commit(rules('pull-request'));
  assert.match((await pushMain(joining)).text, /^Not pushed\. This project ships through pull requests[\s\S]*gh pr create[\s\S]*GESSO_NO_PR=/);
  assert.equal((await push(joining)).ok, true, 'a branch is what it asks for');
  git('push', '-q', 'origin', 'HEAD:main');
  // Not by words alone, which need no review, nor by changing the rule in the same push, nor by leaving gesso.
  for (const change of [{ 'README.md': 'words\n' }, rules('main')]) assert.match((await pushMain(commit(change))).text, /ships through pull requests/);
  git('rm', '-q', 'gesso.json');
  assert.match((await pushMain(commit({}))).text, /ships through pull requests/);
});

test('with a reason, a push goes past the pull request and the reason is kept', async () => {
  git('push', '-q', 'origin', `${commit({ 'gesso.json': '{ "kinds": ["node"], "ships": "pull-request" }' })}:main`);
  const sha = commit({ 'README.md': 'words\n' });
  assert.equal((await pushMain(sha)).ok, false);
  process.env.GESSO_NO_PR = 'GitHub is down and the page is broken';
  try {
    assert.equal((await pushMain(sha)).ok, true);
  } finally {
    delete process.env.GESSO_NO_PR;
  }
  const kept = readFileSync(join(world, 'state/push.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { sha: string; noPr?: string; ok: boolean });
  assert.deepEqual(kept.filter((entry) => entry.sha === sha).map(({ noPr, ok }) => [noPr, ok]), [[undefined, false], ['GitHub is down and the page is broken', true]]);
});

// Until 0.6.1 the rule was read where the two histories meet, which for a push back to an older commit is that commit.
test('taking main back to before the rule is a push to main as well, also when this clone has not fetched the rule', async () => {
  const before = git('rev-parse', 'HEAD');
  const rule = commit({ 'gesso.json': '{ "kinds": ["node"], "ships": "pull-request" }' });
  git('push', '-q', 'origin', 'HEAD:main');
  const back = (remote: string) => checkPush(root, root, { sha: before, ref: 'refs/heads/main', remote });
  assert.match((await back(rule)).text, /ships through pull requests/);

  const other = join(world, `other-${made}`);
  execFileSync('git', ['clone', '-q', '--single-branch', `${root}.git`, other], { stdio: 'pipe' });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'theirs'], { cwd: other });
  execFileSync('git', ['push', '-q', 'origin', 'HEAD:main'], { cwd: other, stdio: 'pipe' });
  const theirs = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: other, encoding: 'utf8' }).trim();
  assert.match((await back(theirs)).text, /ships through pull requests/, 'it is fetched');
  await assert.rejects(back('1'.repeat(40)), /Not pushed\. refs\/heads\/main is at 1111111 there/);
});

test('when the first reviewer could not answer, the push says it once more', async () => {
  // Stand-ins for both programs. Codex fails the way it did sixty times in a row.
  const bin = join(world, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\necho "bwrap: setting up uid map: Permission denied" >&2\nexit 1\n', { mode: 0o755 });
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\nproof=$(git tag -l --format='%(contents:subject)' review-proof)\necho "{\\"structured_output\\": {\\"proof\\": \\"$proof\\", \\"findings\\": []}}"\n`, { mode: 0o755 });
  const { PATH, GESSO_REVIEWER, CODEX_THREAD_ID } = process.env;
  delete process.env.GESSO_REVIEWER;
  delete process.env.CODEX_THREAD_ID;
  process.env.PATH = `${bin}:${PATH}`;
  try {
    const base = git('rev-parse', 'HEAD');
    const sha = commit({ 'a.js': `${CLEAN}export const more = 1;\n` });
    const done = review(root, `project-${made}`, base, sha);
    assert.ok(done);
    const warning = /\n!! CODEX DID NOT REVIEW THIS, claude did instead\..*\n {3}codex: bwrap: setting up uid map: Permission denied/;
    assert.match(describe(done), /^Review of \w+ by claude: 0 findings/);
    assert.match(describe(done), warning);
    const verdict = await pushMain(sha);
    assert.equal(verdict.ok, true, verdict.text);
    assert.match(verdict.text, warning);
  } finally {
    process.env.PATH = PATH;
    if (GESSO_REVIEWER !== undefined) process.env.GESSO_REVIEWER = GESSO_REVIEWER;
    if (CODEX_THREAD_ID !== undefined) process.env.CODEX_THREAD_ID = CODEX_THREAD_ID;
  }
});

test('the first push of a new project has no main to open a pull request against', async () => {
  const sha = commit({ 'gesso.json': '{ "kinds": ["node"], "ships": "pull-request" }' });
  git('update-ref', '-d', 'refs/remotes/origin/main');
  assert.equal((await pushMain(sha)).ok, true);
});

test('a push to main says what goes live, and what keeps the folder there from moving', async () => {
  const live = [{ on: hostname().split('.')[0], what: 'the page', when: 'at once' }, { on: 'elsewhere', what: 'the job', when: 'at the next run' }];
  const before = commit({ 'gesso.json': JSON.stringify({ kinds: ['node'], ships: 'main', live }), 'b.md': 'one\n' });
  git('push', '-q', 'origin', 'HEAD:main');
  const home = join(world, `home-${made}`), folder = join(home, 'repos', `project-${made}`);
  const there = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const { HOME } = process.env;
  process.env.HOME = home;
  try {
    const said = async (sha: string): Promise<string[]> => {
      const { ok, text } = await pushMain(sha);
      assert.equal(ok, true, text);
      return text.split('\n').slice(1);
    };
    const both = [`Live on ${live[0]?.on}: the page. This push reaches it at once.`, 'Live on elsewhere: the job. This push reaches it at the next run.'];
    const sha = commit({ 'a.md': 'two\n', 'b.md': 'two\n' });
    assert.deepEqual(await said(sha), both, 'without a folder there is nothing more to say');
    assert.doesNotMatch((await push(sha)).text, /Live on/, 'a branch goes nowhere yet');

    mkdirSync(join(home, 'repos'), { recursive: true });
    execFileSync('git', ['clone', '-q', `${root}.git`, folder], { stdio: 'pipe' });
    writeFileSync(join(folder, 'gesso.json'), '{}\n');
    assert.deepEqual(await said(sha), both, 'an edit this push leaves alone is in nobody\'s way');
    writeFileSync(join(folder, 'a.md'), 'mine\n');
    writeFileSync(join(folder, 'b.md'), 'mine\n');
    // A hook that runs in a worktree is told where its own repository is.
    process.env.GIT_DIR = join(root, '.git');
    assert.deepEqual(await said(sha), [...both, `But ${folder} can't move forward by itself: it has uncommitted edits in b.md and 1 more, which this push changes.`]);
    delete process.env.GIT_DIR;
    there('checkout', '-q', '.');
    assert.deepEqual(await said(sha), [...both, `But ${folder} can't move forward by itself: it has uncommitted edits in a.md, which this push changes.`]);
    rmSync(join(folder, 'a.md'));
    // Until 0.6.1 only the same path counted, and git stops at these two as well.
    writeFileSync(join(folder, 'notes'), 'mine\n');
    mkdirSync(join(folder, 'plan.md'));
    writeFileSync(join(folder, 'plan.md/one.md'), 'mine\n');
    mkdirSync(join(root, 'notes'));
    const inTheWay = commit({ 'notes/new.md': 'theirs\n', 'plan.md': 'theirs\n' });
    assert.match((await said(inTheWay)).at(-1) ?? '', /uncommitted edits in notes and 1 more, which this push changes\.$/);
    writeFileSync(join(folder, 'b.md'), 'mine\n');
    there('commit', '-qam', 'mine');
    assert.match((await said(sha)).at(-1) ?? '', /it has commits that this push doesn't have\.$/);
    there('checkout', '-q', '-b', 'trial', before);
    assert.match((await said(sha)).at(-1) ?? '', /it is on the branch trial\.$/);
    rmSync(join(folder, '.git'), { recursive: true });
    assert.match((await said(sha)).at(-1) ?? '', /could not be seen/);
  } finally {
    delete process.env.GIT_DIR;
    process.env.HOME = HOME;
  }
});
