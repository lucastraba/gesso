// The shared lint rules. A project's eslint.config.js is two lines: import { lint } from 'gesso/lint'; export default lint();
// Every rule is an error. What a project already breaks when a rule arrives is counted in eslint-suppressions.json, and
// those counts only go down (baseline.ts).
import comments from '@eslint-community/eslint-plugin-eslint-comments';
import type { ESLint, Linter } from 'eslint';
import vue from 'eslint-plugin-vue';
import tseslint from 'typescript-eslint';
import { readConfig } from './config.ts';
import { awaitSubtests } from './rules/await-subtests.ts';
import { noKillByName } from './rules/no-kill-by-name.ts';
import { noPublicBind } from './rules/no-public-bind.ts';

const plugin: ESLint.Plugin = {
  meta: { name: 'gesso' },
  rules: { 'await-subtests': awaitSubtests, 'no-kill-by-name': noKillByName, 'no-public-bind': noPublicBind },
};

const SCRIPT = ['**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'];
const TYPESCRIPT = ['**/*.{ts,mts,cts,tsx}'];
const TESTS = ['**/*.{test,spec}.*', '**/test/**', '**/tests/**', '**/test.mjs'];

const UNUSED = { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true };

const everywhere: Linter.RulesRecord = {
  'gesso/no-kill-by-name': 'error',
  'gesso/await-subtests': 'error',
  'gesso/no-public-bind': 'error',
  eqeqeq: ['error', 'always', { null: 'ignore' }],
  'no-var': 'error',
  'prefer-const': 'error',
  'func-style': ['error', 'expression'],
  'prefer-arrow-callback': 'error',
  // A comment inside counts as content, so an empty catch is fine once it says why.
  'no-empty': 'error',
  'max-lines': ['error', { max: 600, skipBlankLines: true, skipComments: true }],
  '@typescript-eslint/no-unused-vars': ['error', UNUSED],
  '@eslint-community/eslint-comments/require-description': 'error',
  '@eslint-community/eslint-comments/no-unlimited-disable': 'error',
};

const typescript: Linter.RulesRecord = {
  '@typescript-eslint/no-explicit-any': 'error',
  '@typescript-eslint/no-non-null-assertion': 'error',
  '@typescript-eslint/consistent-type-imports': 'error',
  '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
  '@typescript-eslint/ban-ts-comment': ['error', { 'ts-expect-error': 'allow-with-description', 'ts-ignore': true, 'ts-nocheck': true }],
};

const typed: Linter.RulesRecord = {
  // Node's own test functions return a promise that the test runner waits for. For subtests, see gesso/await-subtests.
  '@typescript-eslint/no-floating-promises': ['error', { allowForKnownSafeCalls: [{ from: 'package', package: 'node:test', name: ['test', 'it', 'describe', 'suite'] }] }],
  '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
  '@typescript-eslint/await-thenable': 'error',
  '@typescript-eslint/switch-exhaustiveness-check': ['error', { considerDefaultExhaustiveForUnions: true }],
};

// Where a line breaks is no mistake, and moving text onto its own line can add a space on screen.
const vueLayout: Linter.RulesRecord = Object.fromEntries(Object.entries(vue.rules as Record<string, { meta?: { type?: string } }>)
  .filter(([, rule]) => rule.meta?.type === 'layout').map(([name]) => [`vue/${name}`, 'off']));

export const lint = (root = process.cwd()): Linter.Config[] => {
  const { kinds, lint: options } = readConfig(root);
  const parser = tseslint.parser as Linter.Parser;
  const plugins = {
    gesso: plugin,
    '@typescript-eslint': tseslint.plugin as unknown as ESLint.Plugin,
    '@eslint-community/eslint-comments': comments as ESLint.Plugin,
  };
  const isVue = kinds.includes('vue');
  const script = isVue ? [...SCRIPT, '**/*.vue'] : SCRIPT;
  return [
    { name: 'gesso/ignores', ignores: ['**/dist/**', '**/.*/**', ...options.ignore] },
    { name: 'gesso/comments', linterOptions: { reportUnusedDisableDirectives: 'error' } },
    ...(isVue ? (vue.configs['flat/recommended'] as Linter.Config[]) : []),
    ...(isVue ? [{ name: 'gesso/vue-layout', files: ['**/*.vue'], rules: vueLayout }] : []),
    ...(isVue ? [{ name: 'gesso/vue-script', files: ['**/*.vue'], languageOptions: { parserOptions: { parser } } }] : []),
    { name: 'gesso/parser', files: SCRIPT, languageOptions: { parser } },
    { name: 'gesso/everywhere', files: script, plugins, rules: everywhere },
    { name: 'gesso/typescript', files: isVue ? [...TYPESCRIPT, '**/*.vue'] : TYPESCRIPT, rules: typescript },
    ...(options.typed.length ? [{
      name: 'gesso/typed',
      files: options.typed,
      languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: root, extraFileExtensions: isVue ? ['.vue'] : [] } },
      rules: typed,
    }] : []),
    // What looks unused in one page script is called from another, and a const isn't there yet where a function would be.
    ...(options.pages.length ? [{
      name: 'gesso/pages',
      files: options.pages,
      languageOptions: { sourceType: 'script' },
      rules: {
        '@typescript-eslint/no-unused-vars': ['error', { ...UNUSED, vars: 'local' }],
        '@typescript-eslint/consistent-type-imports': ['error', { disallowTypeAnnotations: false }],
        'func-style': 'off',
      } satisfies Linter.RulesRecord,
    }] : []),
    // Adding to a type that already exists, such as Window, only works with an interface.
    { name: 'gesso/declarations', files: ['**/*.d.ts'], rules: { '@typescript-eslint/consistent-type-definitions': 'off' } },
    // Tests hand over half a record on purpose and grow long; what they check is checked by running them.
    {
      name: 'gesso/tests',
      files: TESTS,
      rules: { 'max-lines': 'off', '@typescript-eslint/no-explicit-any': 'off', '@typescript-eslint/no-non-null-assertion': 'off' },
    },
  ];
};
