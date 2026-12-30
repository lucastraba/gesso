// What a change is, for the review: its code files with their added and removed lines, and what it loosens.
import { createHash } from 'node:crypto';
import { parseBaseline, totals } from './baseline.ts';
import { fileAt, git } from './git.ts';

export type FileChange = { file: string; lines: number; hash: string };

const PROSE = /\.(md|mdx|txt|png|jpe?g|gif|svg|webp|ico|pdf|woff2?|excalidraw)$|(^|\/)(LICENSE|\.gitignore|pnpm-lock\.yaml|uv\.lock)$/;

const changedLines = (diff: string): string[] => diff.split('\n').filter((line) => /^[+-]/.test(line) && !/^(\+\+\+|---) /.test(line));

// The hash covers only the added and removed lines, so a rebase that leaves the change alone keeps its review.
export const changesOf = (root: string, base: string, sha: string): FileChange[] => git(root, 'diff', '--name-only', '--no-renames', base, sha)
  .split('\n').filter((file) => file && !PROSE.test(file))
  .map((file) => {
    const lines = changedLines(git(root, 'diff', '--no-renames', base, sha, '--', file));
    return { file, lines: lines.length, hash: createHash('sha1').update(lines.join('\n')).digest('hex') };
  });

const GATE = /(^|\/)(gesso\.json|eslint\.config\.[a-z]+|tsconfig[^/]*\.json|vitest\.config\.[a-z]+)$|(^|\/)\.githooks\//;
const TEST = /\.(test|spec)\.[a-z]+$|(^|\/)(test\.mjs|test_[^/]*\.py)$/;

// Every way this change makes the checks weaker, as far as a script can tell. The reviewer judges each one.
export const loosened = (root: string, base: string, sha: string): string[] => {
  const found: string[] = [];
  for (const line of git(root, 'diff', '--name-status', '--no-renames', base, sha).split('\n').filter(Boolean)) {
    const [status, file = ''] = line.split('\t');
    if (GATE.test(file) && status !== 'A') found.push(`${file} was ${status === 'D' ? 'deleted' : 'changed'}: it decides what is checked`);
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
