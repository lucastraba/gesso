// gesso join up to the point where it installs packages: that part was tried by hand on a new and on existing projects.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { HOOK, isHookCurrent, joinProject, placeHook } from '../src/start.ts';

const root = mkdtempSync(join(tmpdir(), 'gesso-start-'));
after(() => rmSync(root, { recursive: true, force: true }));
execFileSync('git', ['init', '-q'], { cwd: root });

test('the hook lands executable, and an edited one is noticed', () => {
  assert.equal(isHookCurrent(root), false);
  placeHook(root);
  assert.equal(isHookCurrent(root), true);
  assert.ok(statSync(join(root, HOOK)).mode & 0o100);
  writeFileSync(join(root, HOOK), '#!/bin/sh\n');
  assert.equal(isHookCurrent(root), false);
});

test('a project joins once', () => {
  writeFileSync(join(root, 'gesso.json'), '{}');
  assert.throws(() => joinProject(root), /already has/);
});
