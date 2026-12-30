// The Python rules, on one small project. ruff comes from uvx, as in a real check.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { parseConfig } from '../src/config.ts';
import { ruffArgs } from '../src/python.ts';

const root = mkdtempSync(join(tmpdir(), 'gesso-python-'));
after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, 'vendor'));
const config = parseConfig('{ "kinds": ["node", "python"], "ships": "main", "lint": { "ignore": ["vendor/**"] } }');

const broken = (code: string, file = 'a.py'): string[] => {
  writeFileSync(join(root, file), code);
  const [program = '', ...args] = ruffArgs(config, '--output-format', 'concise');
  const run = spawnSync(program, args, { cwd: root, encoding: 'utf8' });
  rmSync(join(root, file));
  const { status } = run;
  assert.ok(status === 0 || (status === 1 && run.stdout), run.stderr); // 2: ruff itself failed
  return [...run.stdout.matchAll(/: ([A-Z]+\d+) /g)].map(([, rule = '']) => rule);
};

test('a server on every address, a name that does not exist and an exception for everything are stopped', () => {
  assert.deepEqual(broken('def main(server):\n    server.bind(("0.0.0.0", 80))\n'), ['S104']);
  assert.deepEqual(broken('def main(server):\n    server.bind(("127.0.0.1", 80))\n'), []);
  assert.deepEqual(broken('print(total)\n'), ['F821']);
  assert.deepEqual(broken('print(total)  # noqa\n'), ['PGH004']);
  assert.deepEqual(broken('print(1)  # noqa: T201\n'), []);
});

test('foreign files are left alone', () => {
  assert.deepEqual(broken('print(total)\n', 'vendor/a.py'), []);
});
