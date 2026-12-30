import { describe, it } from 'node:test';
import { RuleTester } from 'eslint';
import { awaitSubtests } from '../../src/rules/await-subtests.ts';

RuleTester.describe = describe;
RuleTester.it = it;

new RuleTester().run('await-subtests', awaitSubtests, {
  valid: [
    "import { test } from 'node:test'; test('saves', async () => {});",
    "import { describe, test } from 'node:test'; describe('store', () => { test('saves', async () => {}); });",
    "test('saves', async (t) => { await t.test('twice', async () => {}); });",
    "test('saves', async (t) => { void t.test('twice', async () => {}); });",
    "test('saves', async (t) => { t.after(() => {}); });",
  ],
  invalid: [
    { code: "test('saves', async (t) => { t.test('twice', async () => {}); });", errors: [{ messageId: 'unawaited' }] },
    { code: "test('saves', async ({ test }) => { test('twice', async () => {}); });", errors: [{ messageId: 'unawaited' }] },
    { code: "test('saves', async (t) => { for (const n of [1, 2]) { t.test(`${n}`, async () => {}); } });", errors: [{ messageId: 'unawaited' }] },
  ],
});
