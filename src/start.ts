// gesso join: brings a project in. An empty folder gets a strict TypeScript start with one test; a project that exists gets
// the checks as they are, with what it already breaks counted.
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import ts from 'typescript';
import { countPassed } from './count.ts';
import { git } from './git.ts';

type Package = { name?: string; version?: string; packageManager?: string; scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };

const own = join(import.meta.dirname, '..');
const readPackage = (folder: string): Package => JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as Package;

// The push check, and the line that says which conversation a commit comes from.
export const HOOKS = ['.githooks/pre-push', '.githooks/prepare-commit-msg'];
const ownHook = (hook: string): string => join(own, 'hooks', basename(hook));
export const isGesso = (root: string): boolean => existsSync(join(root, 'package.json')) && readPackage(root).name === 'gesso';
// Git passes over a hook that isn't executable.
export const oldHooks = (root: string): string[] => HOOKS.filter((hook) => {
  const file = join(root, hook);
  return !existsSync(file) || !(statSync(file).mode & 0o100) || readFileSync(file, 'utf8') !== readFileSync(ownHook(hook), 'utf8');
});
// Every version of a gesso hook says so. One that doesn't was written for this project, and is never written over: a project
// that joined before gesso had that hook may have brought its own since.
const isOurs = (root: string, hook: string): boolean => !existsSync(join(root, hook)) || readFileSync(join(root, hook), 'utf8').includes('This file belongs to gesso');
export const ownHooks = (root: string): string[] => HOOKS.filter((hook) => !isOurs(root, hook));
export const notOurs = (hooks: string[]): string =>
  `${hooks.join(' and ')}: this project's own, so it was left as it is, and gesso's isn't there. Move what it does somewhere else (a check goes under steps in gesso.json), remove it, and run pnpm gesso fix`;
// Gives back the hooks it left alone.
export const placeHooks = (root: string): string[] => {
  const own = ownHooks(root);
  mkdirSync(join(root, '.githooks'), { recursive: true });
  for (const hook of HOOKS.filter((one) => !own.includes(one))) {
    copyFileSync(ownHook(hook), join(root, hook));
    chmodSync(join(root, hook), 0o755);
  }
  return own;
};

// Where Git looks for hooks in this clone.
const hooksFolder = (root: string): string => git(root, 'rev-parse', '--path-format=absolute', '--git-path', 'hooks');
const hooksPath = (root: string): string => spawnSync('git', ['config', 'core.hooksPath'], { cwd: root, encoding: 'utf8' }).stdout.trim();
// What stops running once Git looks in .githooks.
const otherHooks = (root: string): string[] => {
  const folder = hooksFolder(root);
  return existsSync(folder) ? readdirSync(folder).filter((name) => !name.endsWith('.sample')) : [];
};

// `pnpm install` switches the hooks on, through "prepare". `pnpm add` in a fresh clone doesn't, and every commit and push from
// there then meets no hook at all, without a word (31 Dec 2026). A copy without .git has nothing to switch on, and nobody
// pushes from the clone of a build machine. A worktree may use the hooks of its main checkout.
export const hooksAreOff = (root: string): boolean => {
  if (process.env.CI || !existsSync(join(root, '.git'))) return false;
  const main = join(git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir'), '..');
  const real = (folder: string): string | null => (existsSync(folder) ? realpathSync(folder) : null);
  const used = real(hooksFolder(root));
  return used === null || ![root, main].some((place) => real(join(place, '.githooks')) === used);
};
// Says what it did, or which hooks somebody has to settle first.
export const turnHooksOn = (root: string): { on: boolean; said: string | null } => {
  if (!hooksAreOff(root)) return { on: true, said: null };
  const others = otherHooks(root);
  if (others.length) {
    return { on: false, said: `Git runs other hooks in this clone, so gesso's stay off: ${others.join(', ')} in ${hooksFolder(root)}. Move what they do to .githooks/ or drop it, then: git config core.hooksPath .githooks` };
  }
  git(root, 'config', 'core.hooksPath', '.githooks');
  return { on: true, said: 'Git runs the hooks in .githooks from now on in this clone.' };
};

const filesOf = (root: string): string[] => git(root, 'ls-files', '--cached', '--others', '--exclude-standard').split('\n').filter(Boolean);

const starter = (name: string): Record<string, string> => ({
  'package.json': `${JSON.stringify({ name, private: true, type: 'module', engines: { node: '>=24.2' }, scripts: { start: 'node src/main.ts', test: 'node --test "test/**/*.test.ts"' } }, null, 2)}\n`,
  'tsconfig.json': `${JSON.stringify({ extends: 'gesso/tsconfig.json', compilerOptions: { types: ['node'] }, include: ['src', 'test'] }, null, 2)}\n`,
  'src/main.ts': `export const greet = (name: string): string => \`Hello, \${name}.\`;\n\nif (import.meta.main) console.log(greet('Lucas'));\n`,
  'test/main.test.ts': `import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { greet } from '../src/main.ts';\n\ntest('greets by name', () => {\n  assert.equal(greet('Ada'), 'Hello, Ada.');\n});\n`,
  '.gitignore': 'node_modules/\n.env*\n',
  'README.md': `# ${name}\n\nWhat it is, in one sentence.\n\n\`pnpm start\` runs it, \`pnpm check\` checks everything.\n`,
  'CLAUDE.md': `# ${name}\n\n- \`pnpm check\` has to pass. The rules come from gesso (\`~/repos/gesso/README.md\`); what this project runs is in \`gesso.json\`.\n- Code reaches \`main\` after \`pnpm gesso review\`, and the push hook sees to it. There is no PR to open.\n- A mistake made twice becomes a rule in gesso, so that every project gets it.\n`,
});

const kindsOf = (root: string, files: string[]): string[] => {
  const { dependencies, devDependencies } = readPackage(root);
  const isVue = 'vue' in { ...dependencies, ...devDependencies } || files.some((file) => file.endsWith('.vue')); // in a workspace, vue is one level down
  const kinds = [isVue ? 'vue' : 'node'];
  if (files.some((file) => file.endsWith('.py'))) kinds.push('python');
  return kinds;
};

const shellWord = (text: string): string => (/^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", String.raw`'\''`)}'`);

// `tsc -p .` doesn't look at the projects a tsconfig refers to, and calls it a pass when there is nothing else in it.
// TypeScript reads the file itself, so comments and what it extends count as they do in a real check.
export const typesOf = (root: string, kinds: string[]): string[] => {
  const file = join(root, 'tsconfig.json');
  if (!existsSync(file)) return [];
  const vueFiles = [{ extension: '.vue', isMixedContent: true, scriptKind: ts.ScriptKind.Deferred }];
  const parsed = ts.getParsedCommandLineOfConfigFile(file, {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: ({ messageText }) => { throw new Error(`tsconfig.json: ${ts.flattenDiagnosticMessageText(messageText, '\n')}`); },
  }, undefined, undefined, vueFiles);
  const others = (parsed?.projectReferences ?? []).map(({ path }) => relative(root, path));
  const paths = [...(parsed?.fileNames.length || !others.length ? ['.'] : []), ...others];
  const checker = kinds.includes('vue') ? 'vue-tsc' : 'tsc';
  return paths.map((path) => {
    // A workspace may have it only where it is used, and a check finds just the root's programs by name.
    const own = join(path, 'node_modules/.bin', checker);
    const isOnlyThere = !existsSync(join(root, 'node_modules/.bin', checker)) && existsSync(join(root, own));
    return `${isOnlyThere ? shellWord(own) : checker} --noEmit -p ${shellWord(path)}`;
  });
};

// What the project's own test command does today is what it may not fall below.
const testsOf = (root: string): object[] => {
  const { test } = readPackage(root).scripts ?? {};
  if (!test || test.includes('no test specified')) return []; // what `npm init` writes
  const run = spawnSync('pnpm', ['-s', 'test'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  const passed = countPassed(`${run.stdout}\n${run.stderr}`);
  if (run.status !== 0 || !passed) {
    throw new Error(`"pnpm test" ${run.status === 0 ? 'passes without saying how many tests ran' : 'fails'}. Repair that first, then run this again:\n${`${run.stdout}\n${run.stderr}`.trim().slice(-1500)}`);
  }
  return [{ name: 'tests', run: 'pnpm -s test', atLeast: passed }];
};

const pnpm = (root: string, ...args: string[]): string => {
  const run = spawnSync('pnpm', args, { cwd: root, encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`pnpm ${args.join(' ')} failed:\n${`${run.stdout}\n${run.stderr}`.trim().slice(-1500)}`);
  return run.stdout.trim();
};

// What a project already has of its own is for whoever joins it to keep or drop, so nothing is touched before that is settled.
const inTheWay = (root: string): string[] => {
  const hooks = hooksPath(root);
  const local = hooks ? [] : otherHooks(root);
  return [
    ...readdirSync(root).filter((file) => /^(eslint\.config\.[cm]?[jt]s|\.eslintrc.*|\.oxlintrc\.json)$/.test(file))
      .map((file) => `${file}: move it away. Afterwards put the rules worth keeping behind the shared ones: export default [...lint(import.meta.dirname), …]`),
    ...local.map((name) => `.git/hooks/${name}: it would stop running. Move it to .githooks/ if it isn't a push check, or list what it checks under steps in gesso.json, and remove it`),
    ...(hooks && hooks !== '.githooks' ? [hooks] : HOOKS.filter((hook) => existsSync(join(root, hook))))
      .map((found) => `${found}: gesso brings its own. List what it checks before a push under steps in gesso.json, and remove it`),
  ];
};

export const joinProject = (root: string): string[] => {
  const write = (file: string, text: string): void => {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  if (existsSync(join(root, 'gesso.json'))) throw new Error('This project already has a gesso.json.');
  const problems = inTheWay(root);
  if (problems.length) throw new Error(`Nothing was changed. First settle:\n${problems.join('\n')}`);
  const isNew = filesOf(root).every((file) => /^(README\.md|LICENSE|\.gitignore)$/.test(file));
  const started = isNew ? Object.entries(starter(basename(root))).filter(([file]) => !existsSync(join(root, file))) : [];
  for (const [file, text] of started) write(file, text);
  if (!existsSync(join(root, 'package.json'))) write('package.json', `${JSON.stringify({ name: basename(root), private: true }, null, 2)}\n`); // no type: its .js files run as they did
  if (isNew) symlinkSync('CLAUDE.md', join(root, 'AGENTS.md'));

  const source = process.env.GESSO_SOURCE ?? `git+https://github.com/lucastraba/gesso.git#v${readPackage(own).version}`;
  try {
    pnpm(root, 'add', '-D', ...(isNew ? ['typescript', '@types/node'] : []), source);
  } catch (error) {
    // Half a start would pass for an existing project on the next try.
    for (const file of isNew ? [...started.map(([name]) => name), 'AGENTS.md'] : []) rmSync(join(root, file), { force: true });
    throw error;
  }
  const files = filesOf(root);
  const kinds = kindsOf(root, files);
  const config = {
    kinds,
    ships: 'main',
    types: typesOf(root, kinds),
    ...(isNew ? { lint: { typed: ['src/**/*.ts'] } } : {}),
    tests: testsOf(root),
  };
  write('gesso.json', `${JSON.stringify(config, null, 2)}\n`);
  const module = readFileSync(join(root, 'package.json'), 'utf8').includes('"type": "module"');
  write(module ? 'eslint.config.js' : 'eslint.config.mjs', "import { lint } from 'gesso/lint';\n\nexport default lint(import.meta.dirname);\n");
  placeHooks(root);
  const settings = readPackage(root);
  // The version that wrote the lockfile, so that every machine installs with the same one.
  settings.packageManager ??= `pnpm@${pnpm(root, '--version')}`;
  const old = settings.scripts?.check;
  const prepare = settings.scripts?.prepare;
  settings.scripts = { ...settings.scripts, prepare: prepare ? `(git config core.hooksPath .githooks || true) && ${prepare}` : 'git config core.hooksPath .githooks || true', check: 'gesso check' };
  write('package.json', `${JSON.stringify(settings, null, 2)}\n`);
  git(root, 'config', 'core.hooksPath', '.githooks');
  return [
    isNew ? 'A new project, with one test.' : 'Joined. Look at gesso.json: list the generated or foreign files under lint.ignore, and the files a tsconfig covers under lint.typed.',
    'gesso.json now says that work is pushed straight to main. If it goes through pull requests, write "ships": "pull-request".',
    'Two things only you can add there: "live", what runs from this folder, and "public": false if nobody else will ever read this repository. Its commits then name the T3 thread they come from.',
    ...(old ? [`"pnpm check" was "${old}". If that did more than lint and types, add it to gesso.json under steps.`] : []),
    ...(isNew ? [] : ['Then: pnpm gesso fix, repair what is quick to repair, pnpm gesso baseline for the rest, and pnpm check.']),
  ];
};
