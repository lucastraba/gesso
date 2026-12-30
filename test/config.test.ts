import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConfig } from '../src/config.ts';

test('a small file is enough, and the rest is empty', () => {
  assert.deepEqual(parseConfig('{ "kinds": ["node"] }'), { kinds: ['node'], lint: { ignore: [], typed: [], pages: [] }, types: [], tests: [], steps: [], needs: [] });
});

test('the projects it needs are kept', () => {
  assert.deepEqual(parseConfig('{ "kinds": ["node"], "needs": ["nyx-ops", "nyx-board"] }').needs, ['nyx-ops', 'nyx-board']);
});

test('a typo is refused, not ignored', () => {
  assert.throws(() => parseConfig('{ "kinds": ["node"], "test": [] }'), /unknown test/);
  assert.throws(() => parseConfig('{ "kinds": ["node"], "lint": { "ignores": [] } }'), /unknown lint\.ignores/);
  assert.throws(() => parseConfig('{ "kinds": ["game"] }'), /kinds must be/);
  assert.throws(() => parseConfig('{ "kinds": ["node"], "needs": "nyx-ops" }'), /needs must be a list/);
});

test('tests without a count are refused', () => {
  assert.throws(() => parseConfig('{ "kinds": ["node"], "tests": [{ "name": "tests", "run": "x" }] }'), /atLeast/);
  assert.throws(() => parseConfig('{ "kinds": ["node"], "tests": [{ "name": "tests", "run": "x", "atLeast": 1, "quick": true }] }'), /under steps/);
});
