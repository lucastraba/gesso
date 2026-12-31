#!/usr/bin/env node
// gesso join              brings this folder in, new or not. From a folder without gesso: node ~/repos/gesso/dist/cli.js join
// gesso check [--quick]   everything, or only what a push waits for
// gesso fix               what the linter can fix by itself, and shrink the baseline to what is left
// gesso baseline          count what a new gesso version finds here, so that it can only go down
// gesso review            a fresh agent reads what isn't on main yet; the push to main waits for it
//        [--again]        also when the last review still holds after a small fix
// gesso answer <n> "…"    what was done about finding n, or why it isn't a problem
// gesso rounds [2026-12]  how many reviews each project's work took that month, and what stopped its pushes
// gesso push              the pre-push hook (.githooks/pre-push)
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, lintArgs, summary } from "./check.js";
import { hasConfig, readConfig } from "./config.js";
import { git } from "./git.js";
import { baseOf, checkPush, parsePushes, projectOf } from "./push.js";
import { fixPython } from "./python.js";
import { answer, current, describe, review } from "./review.js";
import { rounds } from "./rounds.js";
import { isGesso, joinProject, notOurs, placeHooks, renewPrepare, turnHooksOn } from "./start.js";
const [command, ...options] = process.argv.slice(2);
// The counts are of all projects, so they can be asked for from any folder.
const root = command === 'rounds' ? process.cwd() : git(process.cwd(), 'rev-parse', '--show-toplevel');
const eslint = (...extra) => {
    const [program = '', ...args] = lintArgs(...extra);
    return spawnSync(program, args, { cwd: root, stdio: 'inherit' }).status ?? 1;
};
const main = async () => {
    if (command === 'push') {
        let ok = true;
        for (const push of parsePushes(readFileSync(0, 'utf8'))) {
            const verdict = await checkPush(root, process.env.GESSO_PACKAGES ?? root, push, options[0]);
            console.error(verdict.text);
            ok = ok && verdict.ok;
        }
        return ok ? 0 : 1;
    }
    if (command === 'join') {
        console.log(joinProject(root).join('\n'));
        return 0;
    }
    if (command === 'review') {
        // The push compares with main as GitHub has it. Offline, the last known one has to do.
        spawnSync('git', ['fetch', '-q', 'origin'], { cwd: root, timeout: 30_000 });
        const sha = git(root, 'rev-parse', 'HEAD');
        const base = baseOf(root, sha);
        if (git(root, 'status', '--porcelain', '--untracked-files=no'))
            console.log('Uncommitted changes are not part of this review.');
        const holds = base === null || options.includes('--again') ? undefined : current(root, projectOf(root), base, sha);
        if (holds) {
            console.log(`${describe(holds)}\n\nNo new review was made: this one still speaks for what is committed here. If you need another one all the same: pnpm gesso review --again`);
            return 0;
        }
        const done = base === null || base === sha ? null : review(root, projectOf(root), base, sha);
        console.log(done ? describe(done) : 'Nothing to review: no code here that main doesn\'t have.');
        return 0;
    }
    if (command === 'rounds') {
        console.log(rounds(options[0]));
        return 0;
    }
    if (command === 'answer') {
        const sha = git(root, 'rev-parse', 'HEAD');
        const finding = answer(root, projectOf(root), baseOf(root, sha) ?? sha, sha, Number(options[0]), options.slice(1).join(' '));
        console.log(`Answered: ${finding.file}: ${finding.problem}`);
        return 0;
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
    if (command === 'fix') {
        const own = isGesso(root) ? [] : placeHooks(root);
        renewPrepare(root);
        const off = turnHooksOn(root);
        const left = eslint('--fix', ...(existsSync(join(root, 'eslint-suppressions.json')) ? ['--prune-suppressions'] : []));
        const python = fixPython(root, readConfig(root));
        const unsettled = [...(own.length ? [notOurs(own)] : []), ...(off ? [off] : [])];
        if (unsettled.length)
            console.error(unsettled.join('\n'));
        return python || left || (unsettled.length ? 1 : 0);
    }
    if (command === 'baseline')
        return eslint('--suppress-all');
    console.error('Use: gesso join | check [--quick] | fix | baseline | review [--again] | rounds [<month>] | answer <number> "<text>" | push');
    return 1;
};
try {
    process.exitCode = await main();
}
catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
