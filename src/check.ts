// One check for every project: lint, types, the baseline, the project's own steps, and the tests, counted.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { delimiter, dirname, join } from 'node:path';
import { readConfig } from './config.ts';
import { countPassed } from './count.ts';
import { ruffArgs } from './python.ts';
import { hasOldPrepare, hooksAreOff, isGesso, notOurs, oldHooks, ownHooks } from './start.ts';

export type Outcome = { name: string; ok: boolean; seconds: number; output: string; passed?: number };

const eslintBin = join(dirname(createRequire(import.meta.url).resolve('eslint/package.json')), 'bin/eslint.js');

const run = (name: string, command: string[], root: string, shell = false): Promise<Outcome> => new Promise((resolve) => {
  const started = Date.now();
  const [program = '', ...args] = command;
  const child = spawn(program, args, {
    cwd: root,
    shell,
    stdio: ['ignore', 'pipe', 'pipe'],
    // A push is checked in a copy that borrows node_modules through links. pnpm would take that for a broken install and
    // repair it before any `pnpm run`: empty the folder behind the link, which is the real one.
    env: { ...process.env, pnpm_config_verify_deps_before_run: 'false', FORCE_COLOR: '0', NO_COLOR: '1', PATH: `${join(root, 'node_modules/.bin')}${delimiter}${process.env.PATH}` },
  });
  let output = '';
  const collect = (chunk: Buffer) => { output += chunk.toString(); };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  const finish = (ok: boolean) => resolve({ name, ok, seconds: (Date.now() - started) / 1000, output });
  child.on('error', (error) => { output += error.message; finish(false); });
  child.on('close', (code) => finish(code === 0));
});

export const lintArgs = (...extra: string[]): string[] => [process.execPath, eslintBin, '.', ...extra];

// quick: what a push waits for. The tests and the project's slower steps run in the full check.
export const check = async (root: string, quick: boolean): Promise<Outcome[]> => {
  const config = readConfig(root);
  const outcomes = await Promise.all([
    run('lint', lintArgs(), root),
    ...(config.kinds.includes('python') ? [run('python', ruffArgs(config), root)] : []),
    ...config.types.map((command) => run(`types (${command})`, [command], root, true)),
  ]);
  const own = isGesso(root) ? [] : ownHooks(root);
  const old = isGesso(root) ? [] : oldHooks(root).filter((hook) => !own.includes(hook));
  const off = hooksAreOff(root);
  const wrong = [
    ...(own.length ? [notOurs(own)] : []),
    ...(old.length ? [`${old.join(' and ')}: not what this version of gesso brings. Run pnpm gesso fix, and commit it`] : []),
    ...(hasOldPrepare(root) ? ['"prepare" in package.json is the one from before gesso 0.6.2. Run pnpm gesso fix, and commit it'] : []),
    ...(off ? [`${off}\nTo switch them on: pnpm gesso fix`] : []),
  ];
  if (wrong.length) outcomes.push({ name: 'push hook', ok: false, seconds: 0, output: wrong.join('\n') });
  for (const step of config.steps.filter((one) => !quick || one.quick)) outcomes.push(await run(step.name, [step.run], root, true));
  if (quick) return outcomes;
  for (const step of config.tests) {
    const outcome = await run(step.name, [step.run], root, true);
    const passed = countPassed(outcome.output);
    const tooFew = passed === null || passed < step.atLeast;
    if (outcome.ok && tooFew) {
      outcome.ok = false;
      outcome.output += passed === null
        ? '\nThe command succeeded, but no test count could be read from it. Did any test run?'
        : `\nOnly ${passed} tests passed, and gesso.json expects at least ${step.atLeast}. Did a suite stop running?`;
    }
    outcomes.push({ ...outcome, passed: passed ?? 0 });
  }
  return outcomes;
};

export const summary = (outcomes: Outcome[]): string => {
  const failed = outcomes.filter((outcome) => !outcome.ok);
  const details = failed.map(({ name, output }) => `\n✗ ${name}\n${output.trim().split('\n').slice(-40).join('\n')}\n`);
  const line = outcomes.map(({ name, ok, passed, seconds }) => `${name} ${ok ? 'ok' : 'FAILED'}${passed === undefined ? '' : `, ${passed} passed`} (${seconds.toFixed(1)} s)`);
  return [...details, line.join('; ') || 'nothing to check'].join('\n');
};
