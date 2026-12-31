// How often work was reviewed before it went out, and what stopped pushes, from the records this machine keeps anyway.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { everyReviewOf, type Review } from './review.ts';
import { pushLog, stateDir } from './state.ts';

type PushRecord = { at: string; project: string; ok?: boolean; ran?: { name: string; ok: boolean }[] };

// What moving to a new gesso changes. Those reviews say nothing about how work goes.
const SETTINGS = /^(package\.json|gesso\.json|pnpm-lock\.yaml|eslint-suppressions\.json)$|^\.githooks\//;

// Reviews of the same work share a commit: its author and time survive a rebase and an amend. A record from before
// commits were kept has only the newest one, and the first few not even that.
const commitsOf = ({ sha, commit = sha, commits }: Review): string[] => commits ?? [commit.split(' ').slice(0, 2).join(' ')];

// Oldest first in, and each piece of work is a list of its reviews, oldest first.
export const pieces = (reviews: Review[]): Review[][] => {
  const found: { commits: Set<string>; reviews: Review[] }[] = [];
  for (const review of reviews) {
    const commits = commitsOf(review);
    const same = found.filter((piece) => commits.some((commit) => piece.commits.has(commit)));
    const piece = { commits: new Set([...same.flatMap((one) => [...one.commits]), ...commits]), reviews: [...same.flatMap((one) => one.reviews), review] };
    for (const one of same) found.splice(found.indexOf(one), 1);
    found.push(piece);
  }
  return found.map((piece) => piece.reviews.sort((a, b) => a.at.localeCompare(b.at)));
};

const refusals = (pushes: PushRecord[]): string => {
  const refused = pushes.filter(({ ok }) => ok === false); // the first few records don't say
  const by = new Map<string, number>();
  for (const { ran } of refused) {
    const names = ran?.filter(({ ok }) => !ok).map(({ name }) => name) ?? ['pull request'] // what a refusal without a list was, until 0.7.0;
    for (const name of names) by.set(name, (by.get(name) ?? 0) + 1);
  }
  const each = [...by].sort((a, b) => b[1] - a[1]).map(([name, count]) => `${count}× ${name}`).join('; ');
  return `${refused.length} of ${pushes.length}${each ? `: ${each}` : ''}`;
};

const row = (name: string, work: Review[][], pushes: PushRecord[]): string[] => {
  const count = work.flat().length;
  const once = work.filter((reviews) => reviews.length === 1).length;
  return [name, `${work.length}`, `${count}`, ...(work.length ? [(count / work.length).toFixed(1), `${Math.round((100 * once) / work.length)}%`] : ['', '']), refusals(pushes)];
};

// month: such as 2026-12. Work counts in the month of its first review.
export const rounds = (month = new Date().toISOString().slice(0, 7)): string => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Use: gesso rounds [<month, such as 2026-12>]');
  const folder = join(stateDir(), 'reviews');
  const work = new Map((existsSync(folder) ? readdirSync(folder, { withFileTypes: true }) : []).filter((entry) => entry.isDirectory()).map(({ name }) => [name,
    pieces(everyReviewOf(name).reverse()).filter((reviews) => reviews[0]?.at.startsWith(month) && reviews.some(({ files }) => files.some(({ file }) => !SETTINGS.test(file))))]));
  const pushes = (existsSync(pushLog()) ? readFileSync(pushLog(), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as PushRecord) : [])
    .filter(({ at }) => at.startsWith(month));
  const names = [...new Set([...work.keys(), ...pushes.map(({ project }) => project)])]
    .filter((name) => work.get(name)?.length || pushes.some(({ project }) => project === name))
    .sort((a, b) => (work.get(b)?.flat().length ?? 0) - (work.get(a)?.flat().length ?? 0) || a.localeCompare(b));
  if (!names.length) return `No reviews or pushes in ${month} on this machine.`;
  const table = [
    ['project', 'work', 'reviews', 'each', 'one was enough', 'pushes refused'],
    ...names.map((name) => row(name, work.get(name) ?? [], pushes.filter(({ project }) => project === name))),
    ...(names.length > 1 ? [row('all', [...work.values()].flat(), pushes)] : []),
  ];
  const widths = (table[0] ?? []).map((_, column) => Math.max(...table.map((cells) => cells[column]?.length ?? 0)));
  return table.map((cells) => cells.map((cell, column) => (column === 0 || column === cells.length - 1 ? cell.padEnd(widths[column] ?? 0) : cell.padStart(widths[column] ?? 0))).join('  ').trimEnd()).join('\n');
};
