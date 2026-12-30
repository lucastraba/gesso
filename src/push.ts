// The pre-push hook. It checks the pushed commit in a temporary copy, not the working folder, so somebody else's
// half-done edit can't fail your push and your own uncommitted fix can't hide a broken commit.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { homedir, hostname, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { growth, parseBaseline } from './baseline.ts';
import { check, summary, type Outcome } from './check.ts';
import { fileAt, git } from './git.ts';

export type Push = { sha: string; ref: string };

const BASELINE = 'eslint-suppressions.json';

// Git sends one line per ref: <local ref> <local sha> <remote ref> <remote sha>. A deleted branch has only zeros.
export const parsePushes = (stdin: string): Push[] => stdin.split('\n').filter(Boolean)
  .map((line) => line.split(' '))
  .map(([, sha = '', ref = '']) => ({ sha, ref }))
  .filter(({ sha, ref }) => !/^0+$/.test(sha) && !ref.startsWith('refs/tags/'));

// Where this work left the shared branch, or null before the first push.
export const baseOf = (root: string, sha: string): string | null => {
  for (const branch of ['origin/main', 'origin/master']) {
    if (spawnSync('git', ['rev-parse', '--verify', '-q', branch], { cwd: root }).status === 0) return git(root, 'merge-base', branch, sha);
  }
  return null;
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
  const log = join(process.env.GESSO_STATE ?? join(homedir(), '.local/state/gesso'), 'push.jsonl');
  mkdirSync(dirname(log), { recursive: true });
  appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), host: hostname(), ...entry })}\n`);
};

export type Verdict = { ok: boolean; text: string };

export const checkPush = async (root: string, packages: string, { sha, ref }: Push): Promise<Verdict> => {
  const project = git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir').split('/').at(-2);
  if (!fileAt(root, sha, 'gesso.json')) {
    record({ project, sha, ref, checked: false });
    return { ok: true, text: `Push check: NOTHING was checked, ${sha.slice(0, 7)} is from before this project had gesso.json.` };
  }
  const started = Date.now();
  const copy = copyCommit(root, packages, sha);
  let outcomes: Outcome[];
  try {
    outcomes = [checkBaseline(root, baseOf(root, sha), sha), ...await check(copy, true)];
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
  const ok = outcomes.every((outcome) => outcome.ok);
  record({ project, sha, ref, checked: true, ok, seconds: (Date.now() - started) / 1000, ran: outcomes.map((outcome) => ({ name: outcome.name, ok: outcome.ok })) });
  const end = ok ? '' : '\nNot pushed. Fix the lines above (`pnpm gesso fix` does what can be done by itself), commit, push again.';
  return { ok, text: `${summary(outcomes)}${end}` };
};
