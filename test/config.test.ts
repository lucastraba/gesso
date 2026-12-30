import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConfig } from '../src/config.ts';

test('a small file is enough, and the rest is empty', () => {
  assert.deepEqual(parseConfig('{ "kinds": ["node"] }'), { kinds: ['node'], lint: { ignore: [], typed: [], pages: [] }, types: [], tests: [], steps: [], needs: [], reminders: [] });
});

test('the projects it needs are kept', () => {
  assert.deepEqual(parseConfig('{ "kinds": ["node"], "needs": ["tools", "board"] }').needs, ['tools', 'board']);
});

test('a typo is refused, not ignored', () => {
  assert.throws(() => parseConfig('{ "kinds": ["node"], "test": [] }'), /unknown test/);
  assert.throws(() => parseConfig('{ "kinds": ["node"], "lint": { "ignores": [] } }'), /unknown lint\.ignores/);
  assert.throws(() => parseConfig('{ "kinds": ["game"] }'), /kinds must be/);
  assert.throws(() => parseConfig('{ "kinds": ["node"], "needs": "tools" }'), /needs must be a list/);
});

test('a reminder needs files and a sentence', () => {
  const reminder = { files: ['src/prompts.ts'], say: 'Run the paid tests.' };
  const parse = (entry: unknown) => parseConfig(JSON.stringify({ kinds: ['node'], reminders: entry })).reminders;
  assert.deepEqual(parse([reminder]), [reminder]);
  assert.throws(() => parse(reminder), /must be a list/);
  assert.throws(() => parse([{ files: ['a'] }]), /needs files and a say/);
  assert.throws(() => parse([{ files: [], say: 'x' }]), /needs files and a say/);
  assert.throws(() => parse([{ files: 'a', say: 'x' }]), /list of strings/);
  assert.throws(() => parse([{ ...reminder, quick: true }]), /unknown quick in reminders/);
  assert.throws(() => parse([null]), /needs files and a say/);
});

test('tests without a count are refused', () => {
  assert.throws(() => parseConfig('{ "kinds": ["node"], "tests": [{ "name": "tests", "run": "x" }] }'), /atLeast/);
  assert.throws(() => parseConfig('{ "kinds": ["node"], "tests": [{ "name": "tests", "run": "x", "atLeast": 1, "quick": true }] }'), /under steps/);
});
