// What a change is, for the review: its code files with their added and removed lines, and what it loosens.
import { createHash } from 'node:crypto';
import { parseBaseline, totals } from './baseline.ts';
import { fileAt, git } from './git.ts';

export type FileChange = { file: string; lines: number; hash: string };

// Generated files are left out too: dist/ is compared with its source by the check.
const PROSE = /(^|\/)dist\/|\.(md|mdx|txt|png|jpe?g|gif|svg|webp|ico|pdf|woff2?|excalidraw)$|(^|\/)(LICENSE|\.gitignore|pnpm-lock\.yaml|uv\.lock)$/;

const changedLines = (diff: string): string[] => diff.split('\n').filter((line) => /^[+-]/.test(line) && !/^(\+\+\+|---) /.test(line));

const hashOf = (lines: string[]): string => createHash('sha1').update(lines.join('\n')).digest('hex');

// The hash covers only the added and removed lines, so a rebase that leaves the change alone keeps its review.
export const changesOf = (root: string, base: string, sha: string): FileChange[] => git(root, 'diff', '--name-only', '-z', '--no-renames', base, sha)
  .split('\0').filter((file) => file && !PROSE.test(file))
  .map((file) => {
    const lines = changedLines(git(root, 'diff', '--no-renames', base, sha, '--', file));
    return { file, lines: lines.length, hash: hashOf(lines) };
  });

const GATE = /(^|\/)(gesso\.json|eslint\.config\.[a-z]+|tsconfig[^/]*\.json|vitest\.config\.[a-z]+)$|(^|\/)\.githooks\//;
const TEST = /\.(test|spec)\.[a-z]+$|(^|\/)(test\.mjs|test_[^/]*\.py)$/;

// Every way this change makes the checks weaker, as far as a script can tell. The reviewer judges each one.
export const loosened = (root: string, base: string, sha: string): string[] => {
  const found: string[] = [];
  const parts = git(root, 'diff', '--name-status', '-z', '--no-renames', base, sha).split('\0');
  for (let at = 0; at + 1 < parts.length; at += 2) {
    const status = parts[at], file = parts[at + 1] ?? '';
    // The hash tells this edit from a later one to the same file, which has to be read again.
    const edit = (): string => hashOf(changedLines(git(root, 'diff', '--no-renames', base, sha, '--', file))).slice(0, 7);
    if (GATE.test(file) && status !== 'A') found.push(`${file} was ${status === 'D' ? 'deleted' : `changed (${edit()})`}: it decides what is checked`);
    if (TEST.test(file) && status === 'D') found.push(`${file} was deleted: it holds tests`);
    if (status === 'D' || PROSE.test(file)) continue;
    const added = changedLines(git(root, 'diff', '--no-renames', base, sha, '--', file)).filter((text) => text.startsWith('+'));
    const silenced = added.filter((text) => /(eslint|oxlint)-disable|@ts-(expect-error|ignore|nocheck)|# (noqa|type: ignore)/.test(text)).length;
    const skipped = added.filter((text) => /\b(test|it|describe)\.(skip|only|todo)\b|\bskip: |pytest\.mark\.skip/.test(text)).length;
    if (silenced) found.push(`${file}: ${silenced} new comment(s) that silence a rule`);
    if (skipped) found.push(`${file}: ${skipped} new test(s) skipped or singled out`);
  }
  const before = totals(parseBaseline(fileAt(root, base, 'eslint-suppressions.json')));
  for (const [rule, count] of totals(parseBaseline(fileAt(root, sha, 'eslint-suppressions.json')))) {
    if (count > (before.get(rule) ?? 0)) found.push(`eslint-suppressions.json: ${rule} went from ${before.get(rule) ?? 0} to ${count}`);
  }
  return found;
};
