// What a change is, for the review: its code files with their added and removed lines, and what it loosens.
import { createHash } from 'node:crypto';
import { parseBaseline, totals } from './baseline.ts';
import { fileAt, git } from './git.ts';

export type FileChange = { file: string; lines: number; hash: string };

const BUILT = /(^|\/)dist\//;
const PROSE = /\.(md|mdx|txt|png|jpe?g|gif|svg|webp|ico|pdf|woff2?|excalidraw)$|(^|\/)(LICENSE|\.gitignore|pnpm-lock\.yaml|uv\.lock)$/;

const changedLines = (diff: string): string[] => diff.split('\n').filter((line) => /^[+-]/.test(line) && !/^(\+\+\+|---) /.test(line));

const hashOf = (lines: string[]): string => createHash('sha1').update(lines.join('\n')).digest('hex');

// The hash covers only the added and removed lines, so a rebase that leaves the change alone keeps its review.
// Built files are left out next to the source they come from. On their own they are what somebody changed.
export const changesOf = (root: string, base: string, sha: string): FileChange[] => {
  const code = git(root, 'diff', '--name-only', '-z', '--no-renames', base, sha).split('\0').filter((file) => file && !PROSE.test(file));
  const written = code.filter((file) => !BUILT.test(file));
  return (written.length ? written : code).map((file) => {
    const lines = changedLines(git(root, 'diff', '--no-renames', base, sha, '--', file));
    return { file, lines: lines.length, hash: hashOf(lines) };
  });
};

const GATE = /(^|\/)(gesso\.json|eslint\.config\.[a-z]+|tsconfig[^/]*\.json|vitest\.config\.[a-z]+)$|(^|\/)\.githooks\//;
const TEST = /\.(test|spec)\.[a-z]+$|(^|\/)(test\.(mjs|ts)|test_[^/]*\.py)$/;

// gesso.json, compared by meaning: raising the number of tests that must pass is what adding tests asks for.
const changedConfig = (root: string, base: string, sha: string): string[] => {
  type Tests = { tests?: { name?: string; atLeast?: number }[] };
  const [before = {}, after = {}] = [base, sha].map((commit) => JSON.parse(fileAt(root, commit, 'gesso.json') ?? '{}') as Tests);
  const rest = (config: Tests): string => JSON.stringify({ ...config, tests: config.tests?.map((step) => ({ ...step, atLeast: 0 })) });
  const fewer = (after.tests ?? []).flatMap(({ name, atLeast = 0 }) => {
    const was = before.tests?.find((step) => step.name === name)?.atLeast ?? 0;
    return atLeast < was ? [`gesso.json: "${name}" asks for ${atLeast} tests, it was ${was}`] : [];
  });
  return [...(rest(before) === rest(after) ? [] : [`gesso.json was changed (${hashOf([rest(after)]).slice(0, 7)}): it decides what is checked`]), ...fewer];
};

// A test script that names fewer files is still green, so a script that was changed or removed is worth a look.
const changedScripts = (root: string, base: string, sha: string, file: string): string[] => {
  type Scripts = { scripts?: Record<string, string> };
  const [before = {}, after = {}] = [base, sha].map((commit) => (JSON.parse(fileAt(root, commit, file) ?? '{}') as Scripts).scripts);
  return Object.keys(before).filter((name) => before[name] !== after[name]).map((name) => `${file}: the script "${name}" is now ${after[name] ?? 'gone'}`);
};

// Every way this change makes the checks weaker, as far as a script can tell. The reviewer judges each one. The hashes tell
// one skipped test or edit from the next, so a later one in the same file is read again.
export const loosened = (root: string, base: string, sha: string): string[] => {
  const found: string[] = [];
  const parts = git(root, 'diff', '--name-status', '-z', '--no-renames', base, sha).split('\0');
  for (let at = 0; at + 1 < parts.length; at += 2) {
    const status = parts[at], file = parts[at + 1] ?? '';
    const edit = (): string => hashOf(changedLines(git(root, 'diff', '--no-renames', base, sha, '--', file))).slice(0, 7);
    if (status === 'M' && file === 'gesso.json') found.push(...changedConfig(root, base, sha));
    else if (GATE.test(file) && status !== 'A') found.push(`${file} was ${status === 'D' ? 'deleted' : `changed (${edit()})`}: it decides what is checked`);
    if (/(^|\/)package\.json$/.test(file)) found.push(...changedScripts(root, base, sha, file));
    if (TEST.test(file) && status === 'D') found.push(`${file} was deleted: it holds tests`);
    if (status === 'D' || PROSE.test(file)) continue;
    const added = changedLines(git(root, 'diff', '--no-renames', base, sha, '--', file)).filter((text) => text.startsWith('+'));
    const silenced = added.filter((text) => /(eslint|oxlint)-disable|@ts-(expect-error|ignore|nocheck)|# (noqa|type: ignore)/.test(text));
    const skipped = added.filter((text) => /\b(test|it|describe|suite)\.(skip|only|todo|skipIf|runIf)\b|\bskip\s*:|(unittest|mark)\.(skip|xfail)/.test(text));
    if (silenced.length) found.push(`${file}: ${silenced.length} new comment(s) that silence a rule (${hashOf(silenced).slice(0, 7)})`);
    if (skipped.length) found.push(`${file}: ${skipped.length} new test(s) skipped or singled out (${hashOf(skipped).slice(0, 7)})`);
  }
  const before = totals(parseBaseline(fileAt(root, base, 'eslint-suppressions.json')));
  for (const [rule, count] of totals(parseBaseline(fileAt(root, sha, 'eslint-suppressions.json')))) {
    if (count > (before.get(rule) ?? 0)) found.push(`eslint-suppressions.json: ${rule} went from ${before.get(rule) ?? 0} to ${count}`);
  }
  return found;
};
