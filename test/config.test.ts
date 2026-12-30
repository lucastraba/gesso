import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConfig } from '../src/config.ts';

test('a small file is enough, and the rest is empty', () => {
  assert.deepEqual(parseConfig('{ "kinds": ["node"], "ships": "main" }'), { kinds: ['node'], ships: 'main', public: undefined, live: [], lint: { ignore: [], typed: [], pages: [] }, types: [], tests: [], steps: [], needs: [], reminders: [] });
});

test('the projects it needs are kept', () => {
  assert.deepEqual(parseConfig('{ "kinds": ["node"], "ships": "main", "needs": ["tools", "board"] }').needs, ['tools', 'board']);
});

test('a typo is refused, not ignored', () => {
  assert.throws(() => parseConfig('{ "kinds": ["node"], "test": [] }'), /unknown test/);
  assert.throws(() => parseConfig('{ "kinds": ["node"], "ships": "main", "lint": { "ignores": [] } }'), /unknown lint\.ignores/);
  assert.throws(() => parseConfig('{ "kinds": ["game"] }'), /kinds must be/);
  assert.throws(() => parseConfig('{ "kinds": ["node"], "ships": "main", "needs": "tools" }'), /needs must be a list/);
});

test('a project has to say how it ships', () => {
  assert.throws(() => parseConfig('{ "kinds": ["node"] }'), /ships must say how a change reaches main/);
  assert.throws(() => parseConfig('{ "kinds": ["node"], "ships": "pr" }'), /ships must say/);
  assert.equal(parseConfig('{ "kinds": ["node"], "ships": "pull-request" }').ships, 'pull-request');
});

test('public is said clearly, or not at all', () => {
  assert.equal(parseConfig('{ "kinds": ["node"], "ships": "main", "public": false }').public, false);
  assert.throws(() => parseConfig('{ "kinds": ["node"], "ships": "main", "public": "no" }'), /public must be true or false/);
});

test('what is live names the machine, the part and the moment', () => {
  const page = { on: 'server', what: 'the page', when: 'at once' };
  const parse = (entry: unknown) => parseConfig(JSON.stringify({ kinds: ['node'], ships: 'main', live: entry })).live;
  assert.deepEqual(parse([page]), [page]);
  assert.throws(() => parse(page), /live must be a list/);
  assert.throws(() => parse([{ ...page, when: ' ' }]), /needs on .*what .*when/);
  assert.throws(() => parse([{ on: 'server', what: 'the page' }]), /needs on/);
  assert.throws(() => parse([{ ...page, restart: 'web' }]), /nothing else/);
  assert.throws(() => parse([null]), /needs on/);
});

test('a reminder needs files and a sentence', () => {
  const reminder = { files: ['src/prompts.ts'], say: 'Run the paid tests.' };
  const parse = (entry: unknown) => parseConfig(JSON.stringify({ kinds: ['node'], ships: 'main', reminders: entry })).reminders;
  assert.deepEqual(parse([reminder]), [reminder]);
  assert.throws(() => parse(reminder), /must be a list/);
  assert.throws(() => parse([{ files: ['a'] }]), /needs files and a say/);
  assert.throws(() => parse([{ files: [], say: 'x' }]), /needs files and a say/);
  assert.throws(() => parse([{ files: 'a', say: 'x' }]), /list of strings/);
  assert.throws(() => parse([{ ...reminder, quick: true }]), /unknown quick in reminders/);
  assert.throws(() => parse([null]), /needs files and a say/);
});

test('tests without a count are refused', () => {
  assert.throws(() => parseConfig('{ "kinds": ["node"], "ships": "main", "tests": [{ "name": "tests", "run": "x" }] }'), /atLeast/);
  assert.throws(() => parseConfig('{ "kinds": ["node"], "ships": "main", "tests": [{ "name": "tests", "run": "x", "atLeast": 1, "quick": true }] }'), /under steps/);
});
