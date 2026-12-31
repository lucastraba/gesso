import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countPassed } from '../src/count.ts';

test('reads each runner', () => {
  assert.equal(countPassed('ℹ tests 420\nℹ pass 418\nℹ fail 2\n'), 418);
  assert.equal(countPassed('# tests 3\n# pass 3\n'), 3);
  assert.equal(countPassed(' Test Files  2 passed (2)\n      Tests  1 failed | 57 passed (58)\n'), 57);
  assert.equal(countPassed('===== 336 passed, 2 skipped in 12.31s =====\n'), 336);
  assert.equal(countPassed('Ran 12 tests in 0.004s\n\nOK\n'), 12);
  assert.equal(countPassed('PASS the card moves\n\n12 of 12 passed\n\n3 of 4 passed\n2 of 2 scripts passed\n'), 15);
});

test('two suites in one command add up', () => {
  assert.equal(countPassed('ℹ pass 10\n…\n336 passed in 2.0s\n'), 346);
});

test('no count is not zero: nothing could be read', () => {
  assert.equal(countPassed('All good!\n'), null);
});
