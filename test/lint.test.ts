// The shared rules on small projects: what each kind of file may and may not do.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ESLint } from 'eslint';
import { lint } from '../src/lint.ts';

const root = mkdtempSync(join(tmpdir(), 'gesso-lint-'));
after(() => rmSync(root, { recursive: true, force: true }));
writeFileSync(join(root, 'gesso.json'), JSON.stringify({ kinds: ['node', 'vue'], lint: { pages: ['ui/**'], typed: ['typed/**/*.ts'] } }));
writeFileSync(join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ['typed'] }));
mkdirSync(join(root, 'typed'));

const broken = async (file: string, code: string): Promise<string[]> => {
  if (file.startsWith('typed/')) writeFileSync(join(root, file), code);
  const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: lint(root) });
  const [result] = await eslint.lintText(code, { filePath: join(root, file) });
  return result?.messages.map((message) => message.ruleId ?? message.message) ?? [];
};

test('page scripts share one scope: a top-level function used by another file is fine, a leftover inside one is not', async () => {
  assert.deepEqual(await broken('ui/a.ts', 'function draw() {}\n'), []);
  assert.deepEqual(await broken('ui/a.ts', 'function draw() { const left = 1; }\n'), ['@typescript-eslint/no-unused-vars']);
  assert.deepEqual(await broken('src/a.ts', 'const draw = () => {};\n'), ['@typescript-eslint/no-unused-vars']);
});

test('interface is for adding to a type that exists', async () => {
  assert.deepEqual(await broken('ui/page.d.ts', 'interface Window { model: string }\n'), []);
  assert.deepEqual(await broken('src/a.ts', 'export interface Item { id: string }\n'), ['@typescript-eslint/consistent-type-definitions']);
});

test('a switch covers every case, or says what happens to the rest', async () => {
  const code = (rest: string) => `type Kind = 'a' | 'b';\nexport const name = (kind: Kind): string => {\n  switch (kind) {\n    case 'a': return 'A';\n${rest}  }\n  return '';\n};\n`;
  assert.deepEqual(await broken('typed/a.ts', code('')), ['@typescript-eslint/switch-exhaustiveness-check']);
  assert.deepEqual(await broken('typed/a.ts', code("    default: return 'other';\n")), []);
});

test('a promise nobody waits for is caught', async () => {
  assert.deepEqual(await broken('typed/b.ts', 'const save = async () => 1;\nsave();\nexport {};\n'), ['@typescript-eslint/no-floating-promises']);
});

test("Node's test runner waits for its own tests", async () => {
  writeFileSync(join(root, 'typed/node.d.ts'), "declare module 'node:test' { export function test(name: string, run: () => Promise<void>): Promise<void>; }\n");
  const code = (call: string) => `import { test } from 'node:test';\nconst save = async () => {};\n${call}\n`;
  assert.deepEqual(await broken('typed/c.ts', code("test('saves', async () => { await save(); });")), []);
  assert.deepEqual(await broken('typed/c.ts', code("test('saves', async () => { save(); });")), ['@typescript-eslint/no-floating-promises']);
});

test('an empty catch and a silenced rule both need a reason', async () => {
  assert.deepEqual(await broken('src/a.ts', 'try { go(); } catch {}\n'), ['no-empty']);
  assert.deepEqual(await broken('src/a.ts', 'try { go(); } catch { /* the file may not be there yet */ }\n'), []);
  assert.deepEqual(await broken('src/a.ts', '// eslint-disable-next-line no-var\nvar a = 1; go(a);\n'), ['@eslint-community/eslint-comments/require-description']);
  assert.deepEqual(await broken('src/a.ts', '// eslint-disable-next-line no-var -- the old loader reads it off window\nvar a = 1; go(a);\n'), []);
});

test('Vue files get the same rules', async () => {
  assert.deepEqual(await broken('src/App.vue', '<script setup lang="ts">\nconst a: any = 1;\n</script>\n\n<template>\n  <p>{{ a }}</p>\n</template>\n'), ['@typescript-eslint/no-explicit-any']);
});

test('a Vue template may break its lines anywhere, and still has to be right', async () => {
  const page = (body: string) => `<script setup lang="ts">\nconst rows = [1];\n</script>\n\n<template>\n  ${body}\n</template>\n`;
  assert.deepEqual(await broken('src/App.vue', page('<p id="a" class="b">{{ rows }}</p>')), []);
  assert.deepEqual(await broken('src/App.vue', page('<div><p v-for="row in rows">{{ row }}</p></div>')), ['vue/require-v-for-key']);
});

test('tsx files are checked too', async () => {
  assert.deepEqual(await broken('src/a.tsx', 'export const Row = (item: any) => <p>{item.name}</p>;\n'), ['@typescript-eslint/no-explicit-any']);
});
