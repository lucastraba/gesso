// gesso.json, the one file that says what a project is. Projects differ by kind and by what they run, never by how strict.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const KINDS = ['node', 'vue', 'python'] as const;
export type Kind = (typeof KINDS)[number];
// quick: takes a few seconds at most, so a push waits for it too.
export type Step = { name: string; run: string; quick?: boolean };
// atLeast: fewer passing tests than this fails, so a suite that quietly stops running is noticed.
export type TestStep = Step & { atLeast: number };
// say: a sentence for whoever pushes a change to one of these files, about something no check can do.
export type Reminder = { files: string[]; say: string };
export type Config = {
  kinds: Kind[];
  // ignore: generated or foreign files. typed: files covered by a tsconfig, which get the rules that need types.
  // pages: plain <script> files, which share one scope and can't import.
  lint: { ignore: string[]; typed: string[]; pages: string[] };
  types: string[];
  tests: TestStep[];
  steps: Step[];
  // Other projects of the same owner whose code this one loads from ~/repos/<name>. The full check puts them there.
  needs: string[];
  reminders: Reminder[];
};

const KEYS = new Set(['$schema', 'kinds', 'lint', 'types', 'tests', 'steps', 'needs', 'reminders']);

const strings = (value: unknown, where: string): string[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw new Error(`gesso.json: ${where} must be a list of strings`);
  return value as string[];
};

const steps = (value: unknown, where: string): Record<string, unknown>[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`gesso.json: ${where} must be a list`);
  for (const item of value) {
    if (typeof item?.name !== 'string' || typeof item?.run !== 'string') throw new Error(`gesso.json: every entry in ${where} needs a name and a run`);
    if (item.quick !== undefined && typeof item.quick !== 'boolean') throw new Error(`gesso.json: quick in ${where} must be true or false`);
  }
  return value;
};

const reminders = (value: unknown): Reminder[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('gesso.json: reminders must be a list');
  return value.map((item: Record<string, unknown> | null) => {
    const { files, say, ...rest } = item ?? {};
    const odd = Object.keys(rest);
    if (odd.length) throw new Error(`gesso.json: unknown ${odd.join(', ')} in reminders`);
    const patterns = strings(files, 'files in reminders');
    if (!patterns.length || typeof say !== 'string' || !say.trim()) throw new Error('gesso.json: every entry in reminders needs files and a say');
    return { files: patterns, say };
  });
};

export const parseConfig = (text: string): Config => {
  const raw = JSON.parse(text) as Record<string, unknown>;
  const unknown = Object.keys(raw).filter((key) => !KEYS.has(key));
  if (unknown.length) throw new Error(`gesso.json: unknown ${unknown.join(', ')}`);
  const kinds = strings(raw.kinds, 'kinds');
  const strange = kinds.filter((kind) => !KINDS.includes(kind as Kind));
  if (!kinds.length || strange.length) throw new Error(`gesso.json: kinds must be some of ${KINDS.join(', ')}`);
  const lint = (raw.lint ?? {}) as Record<string, unknown>;
  const odd = Object.keys(lint).filter((key) => !['ignore', 'typed', 'pages'].includes(key));
  if (odd.length) throw new Error(`gesso.json: unknown lint.${odd.join(', lint.')}`);
  const tests = steps(raw.tests, 'tests').map((step) => {
    if (step.quick !== undefined) throw new Error('gesso.json: a push never waits for tests, so quick belongs under steps');
    if (!Number.isInteger(step.atLeast) || (step.atLeast as number) < 1) throw new Error(`gesso.json: tests "${step.name}" needs atLeast, the fewest tests that must pass`);
    return step as TestStep;
  });
  return {
    kinds: kinds as Kind[],
    lint: { ignore: strings(lint.ignore, 'lint.ignore'), typed: strings(lint.typed, 'lint.typed'), pages: strings(lint.pages, 'lint.pages') },
    types: strings(raw.types, 'types'),
    tests,
    steps: steps(raw.steps, 'steps') as Step[],
    needs: strings(raw.needs, 'needs'),
    reminders: reminders(raw.reminders),
  };
};

export const hasConfig = (root: string): boolean => existsSync(join(root, 'gesso.json'));
export const readConfig = (root: string): Config => parseConfig(readFileSync(join(root, 'gesso.json'), 'utf8'));
