import { describe, it } from 'node:test';
import { RuleTester } from 'eslint';
import { noPublicBind } from '../../src/rules/no-public-bind.ts';

RuleTester.describe = describe;
RuleTester.it = it;

new RuleTester().run('no-public-bind', noPublicBind, {
  valid: [
    "server.listen(4810, '127.0.0.1');",
    "server.listen(port, host, () => {});",
    "server.listen({ port, host: '127.0.0.1' });",
    "server.listen('/run/user/1000/app.sock');",
    "if (host === '0.0.0.0') refuse();",
    'player.listen();',
    'events.listen(() => {});',
  ],
  invalid: [
    { code: "server.listen(4810, '0.0.0.0');", errors: [{ messageId: 'everywhere' }] },
    { code: "serve({ port, hostname: '::' });", errors: [{ messageId: 'everywhere' }] },
    { code: 'server.listen(4810);', errors: [{ messageId: 'unnamed' }] },
    { code: 'server.listen(port, () => log(port));', errors: [{ messageId: 'unnamed' }] },
  ],
});
