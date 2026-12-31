// The pre-push hook. It checks the pushed commit in a temporary copy, not the working folder, so somebody else's
// half-done edit can't fail your push and your own uncommitted fix can't hide a broken commit.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { basename, dirname, join, matchesGlob } from 'node:path';
import { growth, parseBaseline } from './baseline.ts';
import { check, summary, type Outcome } from './check.ts';
import { parseConfig, type Config, type Reminder } from './config.ts';
import { fileAt, git } from './git.ts';
import { goesLive } from './live.ts';
import { missing, secondChoice } from './review.ts';
import { pushLog } from './state.ts';

// remote: what the branch is on GitHub right now, which this clone may not have fetched.
export type Push = { sha: string; ref: string; remote?: string };

const BASELINE = 'eslint-suppressions.json';

// Git sends one line per ref: <local ref> <local sha> <remote ref> <remote sha>. A deleted branch has only zeros.
export const parsePushes = (stdin: string): Push[] => stdin.split('\n').filter(Boolean)
  .map((line) => line.split(' '))
  .map(([, sha = '', ref = '', remote = '']) => ({ sha, ref, remote }))
  .filter(({ sha, ref }) => !/^0+$/.test(sha) && !ref.startsWith('refs/tags/'));

// Where this work left the shared branch, or null before the first push.
export const baseOf = (root: string, sha: string): string | null => {
  for (const branch of ['origin/main', 'origin/master']) {
    if (spawnSync('git', ['rev-parse', '--verify', '-q', branch], { cwd: root }).status === 0) return git(root, 'merge-base', branch, sha);
  }
  return null;
};

// The name on GitHub, so that every clone and worktree of a project shares its reviews.
export const projectOf = (root: string): string => {
  const remote = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  return basename(remote || root).replace(/\.git$/, '');
};

const isMain = (ref: string): boolean => /^refs\/heads\/(main|master)$/.test(ref);

// What main on the remote holds at this moment, or null when it has none yet. Somebody may have pushed since the last fetch,
// and a forced push would go over that.
const mainNow = (root: string, { ref, remote }: Push, address: string): string | null => {
  if (!isMain(ref) || !remote || /^0+$/.test(remote)) return null;
  const isHere = () => spawnSync('git', ['cat-file', '-e', `${remote}^{commit}`], { cwd: root }).status === 0;
  if (!isHere()) spawnSync('git', ['fetch', '-q', '--no-tags', '--no-write-fetch-head', address, remote], { cwd: root, timeout: 60_000 });
  if (!isHere()) throw new Error(`Not pushed. ${ref} is at ${remote.slice(0, 7)} there, which this clone doesn't have. Fetch, look at what is new, and push again.`);
  return remote;
};

// Whether this push goes around the pull request its project asks for. What main says now counts, so a push can neither change
// the rule and make use of it at once, nor take main back to before it. GESSO_NO_PR="why" lets one through, and the reason is kept.
const skipsPullRequest = (root: string, { sha, ref }: Push, main: string | null): boolean => {
  if (main === null || !isMain(ref) || process.env.GESSO_NO_PR) return false;
  const says = (commit: string) => (JSON.parse(fileAt(root, commit, 'gesso.json') ?? '{}') as Partial<Config>).ships;
  return (says(main) ?? says(sha)) === 'pull-request';
};
const PULL_REQUEST = `Not pushed. This project ships through pull requests, so main only moves when one is merged on GitHub.
Push your work as a branch and open one: git push origin HEAD:refs/heads/<name>, then gh pr create --head <name>. Run pnpm gesso review before it is merged.
If it can't wait for that: GESSO_NO_PR="why" git push. The reason is kept.`;

// Only main needs a review: a branch is still being worked on. With no review possible (every model is out of quota, say)
// GESSO_NO_REVIEW="why" lets a push through, and the reason is kept.
const checkReview = (root: string, { sha, ref }: Push, base: string | null): Outcome[] => {
  if (base === null || !isMain(ref)) return [];
  const problem = process.env.GESSO_NO_REVIEW ? null : missing(root, projectOf(root), base, sha);
  return [{ name: process.env.GESSO_NO_REVIEW ? 'review left out' : 'review', ok: problem === null, seconds: 0, output: problem ?? '' }];
};

// The gesso a commit uses. In gesso itself, its own version.
const pinAt = (root: string, commit: string): string | null => {
  const text = fileAt(root, commit, 'package.json');
  if (!text) return null;
  const { name, version, dependencies, devDependencies } = JSON.parse(text);
  return (name === 'gesso' ? version : devDependencies?.gesso ?? dependencies?.gesso) ?? null;
};

export const checkBaseline = (root: string, base: string | null, sha: string): Outcome => {
  const started = Date.now();
  const grown = base === null ? [] : growth(
    parseBaseline(fileAt(root, base, BASELINE)),
    parseBaseline(fileAt(root, sha, BASELINE)),
    pinAt(root, base) !== pinAt(root, sha),
  );
  return { name: 'baseline', ok: grown.length === 0, seconds: (Date.now() - started) / 1000, output: grown.join('\n') };
};

// New code is TypeScript: Node runs it as it is, and half of the checks need its types. A file that another program can only
// load as JavaScript says so in its first lines: "gesso: js -- why".
export const checkLanguage = (root: string, base: string | null, sha: string): Outcome => {
  const added = base === null ? [] : git(root, 'diff', '--name-only', '-z', '-M', '--diff-filter=A', base, sha).split('\0');
  const wrong = added.filter((file) => /\.[cm]?jsx?$/.test(file) && !/\.config\.[cm]?js$|(^|\/)(dist|vendor)\//.test(file))
    .filter((file) => !/gesso: js -- \S/.test(fileAt(root, sha, file)?.split('\n').slice(0, 5).join('\n') ?? ''));
  const output = wrong.map((file) => `${file} is new JavaScript. Write it as .ts, or say in its first lines what can only load JavaScript: // gesso: js -- why`);
  return { name: 'language', ok: !wrong.length, seconds: 0, output: output.join('\n') };
};

// The files this push is about: what differs from the shared branch. Of a branch that is on GitHub already, only what came
// after it, so that a reminder isn't repeated with every push. What a merge brought in from main is in neither.
const pushedFiles = (root: string, { sha, remote }: Push, base: string | null): string[] => {
  if (base === null) return [];
  const since = (from: string) => git(root, 'diff', '--name-only', '-z', '--no-renames', from, sha).split('\0').filter(Boolean);
  const own = since(base);
  if (!remote || spawnSync('git', ['merge-base', '--is-ancestor', remote, sha], { cwd: root }).status !== 0) return own;
  const later = new Set(since(remote));
  return own.filter((file) => later.has(file));
};

// Something a push should make its author think of and no check can do, such as a test that costs money. It never stops one.
const remind = (changed: string[], reminders: Reminder[]): string[] => reminders.flatMap(({ files, say }) => {
  const [first, ...others] = changed.filter((file) => files.some((pattern) => matchesGlob(file, pattern)));
  return first ? [`Reminder (${first}${others.length ? ` and ${others.length} more` : ''} changed): ${say}`] : [];
});

const copyCommit = (root: string, packages: string, sha: string): string => {
  const copy = mkdtempSync(join(tmpdir(), 'gesso-push-'));
  const unpack = 'set -e; git archive --format=tar "$1" > "$2/.tar"; tar -xf "$2/.tar" -C "$2"; rm "$2/.tar"';
  const done = spawnSync('sh', ['-c', unpack, 'sh', sha, copy], { cwd: root, encoding: 'utf8' });
  if (done.status !== 0) throw new Error(`could not copy ${sha}: ${done.stderr}`);
  const folders = git(root, 'ls-tree', '-r', '--name-only', sha).split('\n')
    .filter((file) => /(^|\/)package\.json$/.test(file)).map((file) => dirname(file));
  for (const folder of folders) {
    const modules = join(packages, folder, 'node_modules');
    if (existsSync(modules)) symlinkSync(modules, join(copy, folder, 'node_modules'));
  }
  return copy;
};

const record = (entry: object): void => {
  const log = pushLog();
  mkdirSync(dirname(log), { recursive: true });
  appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), host: hostname(), noReview: process.env.GESSO_NO_REVIEW, noPr: process.env.GESSO_NO_PR, ...entry })}\n`);
};

export type Verdict = { ok: boolean; text: string };

// address: the remote this goes to, by the name or the URL git was given.
export const checkPush = async (root: string, packages: string, push: Push, address = 'origin'): Promise<Verdict> => {
  const { sha, ref } = push;
  const project = projectOf(root);
  const now = mainNow(root, push, address);
  const base = now === null ? baseOf(root, sha) : git(root, 'merge-base', now, sha);
  if (skipsPullRequest(root, push, now ?? base)) {
    record({ project, sha, ref, checked: false, ok: false, ran: [{ name: 'pull request', ok: false }] });
    return { ok: false, text: PULL_REQUEST };
  }
  const config = fileAt(root, sha, 'gesso.json');
  if (!config) {
    const before = now ?? base;
    const left = before !== null && fileAt(root, before, 'gesso.json') !== null;
    const reviewed = left ? checkReview(root, { sha, ref }, base) : [];
    const allowed = reviewed.every((outcome) => outcome.ok);
    record({ project, sha, ref, checked: false, ok: allowed, ran: reviewed.map(({ name, ok }) => ({ name, ok })) });
    const why = left ? 'removes gesso.json' : 'is from before this project had gesso.json';
    return { ok: allowed, text: [`Push check: NOTHING was checked, ${sha.slice(0, 7)} ${why}.`, ...(reviewed.length ? [summary(reviewed)] : [])].join('\n') };
  }
  const started = Date.now();
  const copy = copyCommit(root, packages, sha);
  let outcomes: Outcome[];
  try {
    outcomes = [checkBaseline(root, base, sha), checkLanguage(root, base, sha), ...await check(copy, true), ...checkReview(root, { sha, ref }, base)];
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
  const ok = outcomes.every((outcome) => outcome.ok);
  record({ project, sha, tree: git(root, 'rev-parse', `${sha}^{tree}`), ref, checked: true, ok, seconds: (Date.now() - started) / 1000, ran: outcomes.map((outcome) => ({ name: outcome.name, ok: outcome.ok })) });
  const end = ok ? '' : '\nNot pushed. Fix the lines above (`pnpm gesso fix` does what can be done by itself), commit, push again.';
  const { reminders, live } = parseConfig(config);
  const steppedIn = ok && base !== null && isMain(ref) && !process.env.GESSO_NO_REVIEW ? secondChoice(root, project, base, sha) : null;
  const said = [...remind(pushedFiles(root, push, base), reminders), ...(steppedIn ? [steppedIn] : []), ...(ok && isMain(ref) ? goesLive(root, project, sha, live) : [])];
  return { ok, text: `${[summary(outcomes), ...said].join('\n')}${end}` };
};
