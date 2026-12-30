// Python files, checked by ruff. uvx fetches the pinned version once and keeps it, so a project needs no Python setup.
import { spawnSync } from 'node:child_process';
import type { Config } from './config.ts';

const VERSION = '0.17.8';
// E9 and F: code that can't run, names that don't exist, leftovers. B: well-known traps. PLE: certain mistakes.
// S104: a server on every address, the same rule as gesso/no-public-bind. PGH004: an exception that silences everything.
// RUF100 (stale exceptions) stays out: it also calls an exception stale that a project's own ruff rules need, and deletes it.
// B905 asks for zip(strict=...) everywhere and catches nothing here.
const RULES = 'E9,F,B,PLE,S104,PGH004';

// --isolated: the rules are the same everywhere, whatever a project's own ruff settings say.
export const ruffArgs = (config: Config, ...extra: string[]): string[] => [
  'uvx', '--quiet', `ruff@${VERSION}`, 'check', '--isolated', '--no-cache', '--target-version', 'py314', '--select', RULES, '--ignore', 'B905',
  ...config.lint.ignore.flatMap((pattern) => ['--extend-exclude', pattern]), ...extra, '.',
];

export const fixPython = (root: string, config: Config): number => {
  if (!config.kinds.includes('python')) return 0;
  const [program = '', ...args] = ruffArgs(config, '--fix');
  return spawnSync(program, args, { cwd: root, stdio: 'inherit' }).status ?? 1;
};
