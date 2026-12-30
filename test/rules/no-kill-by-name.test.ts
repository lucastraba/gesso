import { describe, it } from 'node:test';
import { RuleTester } from 'eslint';
import { noKillByName } from '../../src/rules/no-kill-by-name.ts';

RuleTester.describe = describe;
RuleTester.it = it;

new RuleTester().run('no-kill-by-name', noKillByName, {
  valid: [
    'process.kill(child.pid);',
    "execFileSync('kill', [String(pid)]);",
    "execSync('pkill -P 1234');",
    "console.log('never use pkill');",
    "/pkill/.exec(line);",
  ],
  invalid: [
    { code: "execSync('pkill -f hub');", errors: [{ messageId: 'byName' }] },
    { code: "spawnSync('killall', ['node']);", errors: [{ messageId: 'byName' }] },
    { code: "spawnSync('sh', ['-c', 'sleep 1; pkill node']);", errors: [{ messageId: 'byName' }] },
    { code: 'execSync(`pkill -f ${name}`);', errors: [{ messageId: 'byName' }] },
  ],
});
