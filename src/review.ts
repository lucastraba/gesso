// The review before main: a fresh agent that didn't write the code reads the change once, read-only. What it calls blocking
// is fixed or answered in writing. There is one round: small fixes after it don't start another.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { changesOf, loosened, type FileChange } from './change.ts';
import { git } from './git.ts';
import { stateDir } from './state.ts';

export type Finding = { file: string; problem: string; why: string; blocks: boolean; answer?: string };
export type Review = { project: string; sha: string; at: string; reviewer: string; files: FileChange[]; loosened: string[]; findings: Finding[] };

// More new lines than this after a review is a change of its own.
const FIX_LINES = 150;

const folder = (project: string): string => join(stateDir(), 'reviews', project);
const save = (review: Review): void => {
  mkdirSync(folder(review.project), { recursive: true });
  writeFileSync(join(folder(review.project), `${review.sha}.json`), `${JSON.stringify(review, null, 2)}\n`);
};
export const reviewsOf = (project: string): Review[] => {
  if (!existsSync(folder(project))) return [];
  return readdirSync(folder(project)).map((name) => JSON.parse(readFileSync(join(folder(project), name), 'utf8')) as Review)
    .sort((a, b) => b.at.localeCompare(a.at));
};

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['file', 'problem', 'why', 'blocks'],
        properties: {
          file: { type: 'string', description: 'path:line' },
          problem: { type: 'string' },
          why: { type: 'string', description: 'what goes wrong for the person using it, and when' },
          blocks: { type: 'boolean' },
        },
      },
    },
  },
};

export const brief = (base: string, sha: string, weaker: string[]): string => [
  `Code review of one change in this repository: git diff ${base} ${sha}. You did not write it. Read-only: no edits, no git writes, no comments anywhere.`,
  'Read the changed code and what calls it. Correctness first, then data loss, security, and tests that are missing or can\'t fail.',
  'This is the only round. Set "blocks" to true only for a defect that could plausibly reach the person using this, with a concrete case that triggers it. These are one person\'s own tools: style, wording and cases that need several coincidences never block. Report those only when they are worth a line, with "blocks" false. No findings is a fine answer.',
  weaker.length
    ? `This change makes the checks weaker in these ways. Judge each one: is it needed, and does its written reason hold? One that only makes a failing check pass blocks.\n${weaker.map((line) => `- ${line}`).join('\n')}`
    : '',
].filter(Boolean).join('\n\n');

type Answer = { reviewer: string; findings: Finding[] };

const parse = (text: string): Finding[] => {
  const { findings } = JSON.parse(text) as { findings?: unknown };
  if (!Array.isArray(findings)) throw new Error('the reviewer gave no list of findings');
  return findings as Finding[];
};

// Agents' shells often lack the folder a model's command is in: on nyx, codex sits with Homebrew.
const PLACES = [join(homedir(), '.local/bin'), '/home/linuxbrew/.linuxbrew/bin', '/opt/homebrew/bin', '/usr/local/bin'];
const find = (program: string): string | null =>
  [...(process.env.PATH ?? '').split(delimiter), ...PLACES].map((place) => join(place, program)).find((path) => existsSync(path)) ?? null;

type Room = { repo: string; schema: string; out: string; text: string };
type Reviewer = { name: string; read: (room: Room) => Finding[] };

const start = (program: string, args: string[], { repo, text }: Room): string => {
  const path = program.includes('/') ? program : find(program);
  if (!path) throw new Error(`${program} isn't installed here`);
  const run = spawnSync(path, args, { cwd: repo, input: text, encoding: 'utf8', timeout: 900_000, maxBuffer: 1 << 28 });
  if (run.status !== 0) throw new Error((run.error?.message ?? (run.stderr || run.stdout)).trim().slice(-400) || `exit ${run.status}`);
  return run.stdout;
};

const codex: Reviewer = {
  name: 'codex',
  read: (room) => {
    start('codex', ['exec', '--sandbox', 'read-only', '--ephemeral', '--output-schema', room.schema, '-o', room.out, '-'], room);
    return parse(readFileSync(room.out, 'utf8'));
  },
};

const claude: Reviewer = {
  name: 'claude',
  read: (room) => {
    const stdout = start('claude', ['-p', '--output-format', 'json', '--json-schema', readFileSync(room.schema, 'utf8'), '--no-session-persistence',
      '--tools', 'Read,Grep,Glob,Bash', '--allowedTools', 'Read,Grep,Glob,Bash(git diff:*),Bash(git show:*),Bash(git log:*)'], room);
    const { structured_output: found, is_error: failed, result } = JSON.parse(stdout) as { structured_output?: unknown; is_error?: boolean; result?: string };
    if (failed || !found) throw new Error(result?.slice(-400) ?? 'no findings came back');
    return parse(JSON.stringify(found));
  },
};

// The other company's model first, because its blind spots differ from the author's. Codex marks the shells it opens.
const reviewers = (): Reviewer[] => {
  const custom = process.env.GESSO_REVIEWER;
  if (custom) return [{ name: 'custom', read: (room) => { start(custom, [room.out], room); return parse(readFileSync(room.out, 'utf8')); } }];
  return process.env.CODEX_THREAD_ID ? [claude, codex] : [codex, claude];
};

// In a clone of its own without a remote, so the reviewer sees the commits and nothing it does can reach the checkout.
const ask = (root: string, base: string, sha: string, text: string): Answer => {
  const copy = mkdtempSync(join(tmpdir(), 'gesso-review-'));
  try {
    const room: Room = { repo: join(copy, 'repo'), schema: join(copy, 'schema.json'), out: join(copy, 'out.json'), text };
    git(root, 'clone', '-q', '--no-checkout', root, room.repo);
    git(room.repo, 'fetch', '-q', root, base, sha);
    git(room.repo, 'checkout', '-q', '--detach', sha);
    git(room.repo, 'remote', 'remove', 'origin');
    writeFileSync(room.schema, JSON.stringify(SCHEMA));
    const failures: string[] = [];
    for (const { name, read } of reviewers()) {
      try {
        return { reviewer: name, findings: read(room) };
      } catch (error) {
        failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    throw new Error(`Nobody could review this, so it counts as not reviewed.\n${failures.join('\n')}`);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
};

export const review = (root: string, project: string, base: string, sha: string): Review | null => {
  const files = changesOf(root, base, sha);
  if (!files.length) return null;
  const weaker = loosened(root, base, sha);
  const answer = ask(root, base, sha, brief(base, sha, weaker));
  const done: Review = { project, sha, at: new Date().toISOString(), files, loosened: weaker, ...answer };
  save(done);
  return done;
};

export const answer = (project: string, number: number, text: string): Finding => {
  const [latest] = reviewsOf(project);
  const finding = latest?.findings[number - 1];
  if (!latest || !finding) throw new Error(`There is no finding ${number} in the last review of ${project}.`);
  if (text.trim().length < 8) throw new Error('Say what was changed, or why it is not a problem.');
  finding.answer = text.trim();
  save(latest);
  return finding;
};

export const describe = ({ findings, loosened: weaker, sha }: Review): string => {
  const list = findings.map(({ file, problem, why, blocks, answer: said }, index) =>
    `${index + 1}. ${blocks ? 'BLOCKS ' : ''}${file}: ${problem}\n   ${why}${said ? `\n   Answered: ${said}` : ''}`);
  return [
    `Review of ${sha.slice(0, 7)}: ${findings.length} findings, ${findings.filter((finding) => finding.blocks).length} blocking${weaker.length ? `, ${weaker.length} ways the checks got weaker` : ''}.`,
    ...list,
  ].join('\n');
};

const sinceReview = (root: string, reviewed: string, sha: string, file: string): number | null => {
  try {
    return git(root, 'diff', '--numstat', reviewed, sha, '--', file).split('\t').slice(0, 2).reduce((sum, count) => sum + (Number(count) || 0), 0);
  } catch {
    return null; // the reviewed commit was cleaned away after a rebase
  }
};

// Whether a review still speaks for a change: nothing is different since, or only a small fix for what it found. A fix that
// weakens a check is not one of those.
const covers = (root: string, done: Review, files: FileChange[], weaker: string[], sha: string): boolean => {
  const read = new Map(done.files.map(({ file, hash }) => [file, hash]));
  const changed = files.filter(({ file, hash }) => read.get(file) !== hash);
  if (!changed.length) return true;
  if (!done.findings.length || weaker.some((line) => !done.loosened.includes(line))) return false;
  const lines = changed.reduce((sum, { file, lines: all }) => sum + (read.has(file) ? sinceReview(root, done.sha, sha, file) ?? all : all), 0);
  return lines <= FIX_LINES;
};

// Why this change may not go to main yet, or null.
export const missing = (root: string, project: string, base: string, sha: string): string | null => {
  const files = changesOf(root, base, sha);
  if (!files.length) return null;
  const weaker = loosened(root, base, sha);
  const done = reviewsOf(project).find((one) => covers(root, one, files, weaker, sha));
  if (!done) return 'No fresh agent has reviewed this change. Run: pnpm gesso review';
  const open = done.findings.map((finding, index) => ({ ...finding, number: index + 1 })).filter(({ blocks, answer: said }) => blocks && !said);
  if (!open.length) return null;
  return [
    `The review has ${open.length} blocking finding(s) without an answer:`,
    ...open.map(({ file, problem, number }) => `${number}. ${file}: ${problem}`),
    'Fix each, or say why it isn\'t a problem: pnpm gesso answer <number> "<what you did, or why not>"',
  ].join('\n');
};
