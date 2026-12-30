// Projects run dist/, because Node refuses TypeScript inside node_modules. It is committed, so it must match src/.
// Building it checks the types too.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const fresh = mkdtempSync(join(tmpdir(), 'gesso-dist-'));
try {
  execFileSync(join(root, 'node_modules/.bin/tsc'), ['-p', root, '--outDir', fresh], { stdio: 'inherit' });
  const { status, stdout } = spawnSync('diff', ['-r', fresh, join(root, 'dist')], { encoding: 'utf8' });
  if (status !== 0) {
    console.error(`dist/ doesn't match src/. Run pnpm build and commit it.\n${stdout}`);
    process.exitCode = 1;
  }
} finally {
  rmSync(fresh, { recursive: true, force: true });
}
