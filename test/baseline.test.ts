import assert from 'node:assert/strict';
import { test } from 'node:test';
import { growth } from '../src/baseline.ts';

const some = (count: number) => ({ 'a.ts': { eqeqeq: { count } } });

test('a count may go down or stay, and a file may be renamed', () => {
  assert.deepEqual(growth(some(3), some(2), false), []);
  assert.deepEqual(growth(some(3), { 'b.ts': { eqeqeq: { count: 3 } } }, false), []);
});

test('a count that goes up is refused, also together with a new version', () => {
  assert.equal(growth(some(3), some(4), false).length, 1);
  assert.equal(growth(some(3), some(4), true).length, 1);
});

test('a rule without an entry may only record its violations when a new version brings it', () => {
  const withNew = { 'a.ts': { eqeqeq: { count: 3 }, 'no-var': { count: 1 } } };
  assert.equal(growth(some(3), withNew, false).length, 1);
  assert.deepEqual(growth(some(3), withNew, true), []);
});
