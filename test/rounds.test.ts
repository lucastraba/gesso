import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { rounds } from '../src/rounds.ts';

const world = mkdtempSync(join(tmpdir(), 'gesso-rounds-test-'));
process.env.GESSO_STATE = world;
after(() => rmSync(world, { recursive: true, force: true }));

let made = 0;
const reviewed = (project: string, at: string, commits: string[] | undefined, files = ['a.ts'], commit = 'me 1 A title') => {
  made += 1;
  mkdirSync(join(world, 'reviews', project), { recursive: true });
  const review = { project, sha: `s${made}`, commit, commits, at, reviewer: 'codex', files: files.map((file) => ({ file, lines: 1, hash: 'x' })), loosened: [], findings: [] };
  // Every second one as if another review of the same commit had set it aside.
  writeFileSync(join(world, 'reviews', project, `s${made}${made % 2 ? '' : '-until-1'}.json`), JSON.stringify(review));
};
const pushed = (...pushes: object[]) => writeFileSync(join(world, 'push.jsonl'), pushes.map((push) => `${JSON.stringify(push)}\n`).join(''));
const line = (table: string, project: string): string => table.split('\n').find((text) => text.startsWith(`${project} `))?.replace(/ +/g, ' ') ?? '';

beforeEach(() => {
  rmSync(join(world, 'reviews'), { recursive: true, force: true });
  rmSync(join(world, 'push.jsonl'), { force: true });
});

test('reviews that share a commit are one piece of work, whatever else was reviewed in between', () => {
  reviewed('shop', '2026-12-30T10:00:00Z', ['me 1']);
  reviewed('shop', '2026-12-30T10:05:00Z', ['me 7']);
  reviewed('shop', '2026-12-30T10:10:00Z', ['me 2', 'me 1']);
  reviewed('shop', '2026-12-30T10:20:00Z', ['me 3', 'me 2']);
  assert.equal(line(rounds('2026-12'), 'shop'), 'shop 2 4 2.0 50% 0 of 0');
});

test('two pieces of work that a later one brings together are one', () => {
  reviewed('shop', '2026-12-30T10:00:00Z', ['me 1']);
  reviewed('shop', '2026-12-30T10:05:00Z', ['me 2']);
  reviewed('shop', '2026-12-30T10:10:00Z', ['me 2', 'me 1']);
  assert.equal(line(rounds('2026-12'), 'shop'), 'shop 1 3 3.0 0% 0 of 0');
});

test('a record from before commits were kept counts by the commit it read', () => {
  reviewed('shop', '2026-12-30T10:00:00Z', undefined, ['a.ts'], 'me 1 A title');
  reviewed('shop', '2026-12-30T10:05:00Z', ['me 2', 'me 1']);
  assert.match(line(rounds('2026-12'), 'shop'), /^shop 1 2 /);
});

test('a move to another version of the checks is no work, and work counts in the month it began', () => {
  reviewed('shop', '2026-12-30T10:00:00Z', ['me 1'], ['package.json', '.githooks/pre-push']);
  reviewed('shop', '2026-12-31T23:00:00Z', ['me 2']);
  reviewed('shop', '2027-01-01T01:00:00Z', ['me 3', 'me 2']);
  reviewed('bank', '2026-12-31T23:00:00Z', ['me 8'], ['package.json']);
  reviewed('bank', '2027-01-01T01:00:00Z', ['me 9', 'me 8'], ['a.ts']);
  writeFileSync(join(world, 'reviews', '.DS_Store'), '');
  assert.match(line(rounds('2026-12'), 'shop'), /^shop 1 2 /);
  assert.match(line(rounds('2026-12'), 'bank'), /^bank 1 2 /, 'work that began with its settings');
  assert.equal(rounds('2027-01'), 'No reviews or pushes in 2027-01 on this machine.');
  assert.throws(() => rounds('January'), /such as 2026-12/);
  assert.throws(() => rounds('2026-13'), /such as 2026-12/);
});

test('refused pushes are counted by what refused them', () => {
  const push = (ran: object[], ok = false) => ({ at: '2026-12-30T10:00:00Z', project: 'shop', checked: true, ok, ran });
  const lint = { name: 'lint', ok: false };
  pushed(push([lint, { name: 'review', ok: false }]), push([lint]), push([{ name: 'lint', ok: true }], true), { at: '2026-12-30T10:00:00Z', project: 'bank', checked: false, ok: false, ran: [{ name: 'pull request', ok: false }] },
    { at: '2026-12-30T10:00:00Z', project: 'old', checked: false },
    { at: '2026-12-30T10:00:00Z', project: 'game', checked: false, ok: false });
  const table = rounds('2026-12');
  assert.match(line(table, 'shop'), /2 of 3: 2× lint; 1× review$/);
  assert.match(line(table, 'bank'), /1 of 1: 1× pull request$/);
  assert.match(line(table, 'all'), /4 of 6: 2× (lint|pull request); /);
  assert.match(line(table, 'game'), /1 of 1: 1× pull request$/);
  assert.match(line(table, 'old'), /0 of 1$/, 'a record that does not say is no refusal');
});
