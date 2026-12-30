#!/usr/bin/env node
// gesso check [--quick]   everything, or only what a push waits for
// gesso fix               what the linter can fix by itself, and shrink the baseline to what is left
// gesso baseline          count what a new gesso version finds here, so that it can only go down
// gesso push              the pre-push hook (.githooks/pre-push)
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { check, lintArgs, summary } from "./check.js";
import { hasConfig } from "./config.js";
import { git } from "./git.js";
import { checkPush, parsePushes } from "./push.js";
const [command, ...options] = process.argv.slice(2);
const root = git(process.cwd(), 'rev-parse', '--show-toplevel');
const eslint = (...extra) => {
    const [program = '', ...args] = lintArgs(...extra);
    return spawnSync(program, args, { cwd: root, stdio: 'inherit' }).status ?? 1;
};
const main = async () => {
    if (command === 'push') {
        let ok = true;
        for (const push of parsePushes(readFileSync(0, 'utf8'))) {
            const verdict = await checkPush(root, process.env.GESSO_PACKAGES ?? root, push);
            console.error(verdict.text);
            ok = ok && verdict.ok;
        }
        return ok ? 0 : 1;
    }
    if (!hasConfig(root)) {
        console.error(`${root} has no gesso.json.`);
        return 1;
    }
    if (command === 'check') {
        const outcomes = await check(root, options.includes('--quick'));
        console.log(summary(outcomes));
        return outcomes.every((outcome) => outcome.ok) ? 0 : 1;
    }
    if (command === 'fix')
        return eslint('--fix', '--prune-suppressions');
    if (command === 'baseline')
        return eslint('--suppress-all');
    console.error('Use: gesso check [--quick] | fix | baseline | push');
    return 1;
};
process.exitCode = await main();
