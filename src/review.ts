// The review before main: a fresh agent that didn't write the code reads the change once, read-only. What it calls blocking
// is fixed or answered in writing. There is one round: small fixes after it don't start another.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { changesOf, loosened, type FileChange } from './change.ts';
import { git } from './git.ts';
import { stateDir } from './state.ts';

export type Finding = { file: string; problem: string; why: string; blocks: boolean; answer?: string };
// landed: the commit pushed to main with this work. Once main has it, the review speaks only for exactly what it read.
export type Review = { project: string; base: string; sha: string; landed?: string; at: string; reviewer: string; files: FileChange[]; loosened: string[]; findings: Finding[] };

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
  required: ['proof', 'findings'],
  properties: {
    proof: { type: 'string', description: 'the message of the tag review-proof' },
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
  'First run: git show --no-patch review-proof. Put the word in its message in "proof": it shows that you could read this repository. If the command fails, leave "proof" empty.',
  'Read CLAUDE.md or AGENTS.md if there is one, the changed code, and what calls it. Correctness first, then data loss, security, and tests that are missing or can\'t fail.',
  'This is the only round. Set "blocks" to true only for a defect that could plausibly reach the person using this, with a concrete case that triggers it. These are one person\'s own tools: style, wording and cases that need several coincidences never block. Report those only when they are worth a line, with "blocks" false. No findings is a fine answer.',
  weaker.length
    ? `This change makes the checks weaker in these ways. Judge each one: is it needed, and does its written reason hold? One that only makes a failing check pass blocks.\n${weaker.map((line) => `- ${line}`).join('\n')}`
    : '',
].filter(Boolean).join('\n\n');

type Answer = { reviewer: string; findings: Finding[] };

// A sandbox that can't start a command still lets a model answer "no findings" (Codex on nyx, 2026-12-30), so the word
// it could only have read from the repository has to come back.
const parse = (text: string, proof: string): Finding[] => {
  const { findings, proof: said } = JSON.parse(text) as { findings?: unknown; proof?: unknown };
  if (!Array.isArray(findings)) throw new Error('the reviewer gave no list of findings');
  if (typeof said !== 'string' || !said.includes(proof)) throw new Error('the reviewer could not read the repository');
  return findings as Finding[];
};

// Agents' shells often lack the folder a model's command is in: on nyx, codex sits with Homebrew.
const PLACES = [join(homedir(), '.local/bin'), '/home/linuxbrew/.linuxbrew/bin', '/opt/homebrew/bin', '/usr/local/bin'];
const find = (program: string): string | null =>
  [...(process.env.PATH ?? '').split(delimiter), ...PLACES].map((place) => join(place, program)).find((path) => existsSync(path)) ?? null;

type Room = { repo: string; schema: string; out: string; text: string; proof: string };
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
    start('codex', ['exec', '--ignore-user-config', '--sandbox', 'read-only', '--ephemeral', '--output-schema', room.schema, '-o', room.out, '-'], room);
    return parse(readFileSync(room.out, 'utf8'), room.proof);
  },
};

const claude: Reviewer = {
  name: 'claude',
  read: (room) => {
    const stdout = start('claude', ['-p', '--setting-sources', '', '--output-format', 'json', '--json-schema', readFileSync(room.schema, 'utf8'), '--no-session-persistence',
      '--tools', 'Read,Grep,Glob,Bash', '--allowedTools', 'Read,Grep,Glob,Bash(git diff:*),Bash(git show:*),Bash(git log:*)'], room);
    const { structured_output: found, is_error: failed, result } = JSON.parse(stdout) as { structured_output?: unknown; is_error?: boolean; result?: string };
    if (failed || !found) throw new Error(result?.slice(-400) ?? 'no findings came back');
    return parse(JSON.stringify(found), room.proof);
  },
};

// Both leave the machine's own settings out: nyx's Codex pointed at a model that had been retired, and Claude's settings
// allow more than reading. The other company's model first, because its blind spots differ from the author's. Codex marks the shells it opens.
const reviewers = (): Reviewer[] => {
  const custom = process.env.GESSO_REVIEWER;
  if (custom) return [{ name: 'custom', read: (room) => { start(custom, [room.out], room); return parse(readFileSync(room.out, 'utf8'), room.proof); } }];
  return process.env.CODEX_THREAD_ID ? [claude, codex] : [codex, claude];
};

// In a clone of its own without a remote, so the reviewer sees the commits and nothing it does can reach the checkout.
const ask = (root: string, base: string, sha: string, text: string): Answer => {
  const copy = mkdtempSync(join(tmpdir(), 'gesso-review-'));
  try {
    const room: Room = { repo: join(copy, 'repo'), schema: join(copy, 'schema.json'), out: join(copy, 'out.json'), text, proof: randomBytes(6).toString('hex') };
    git(root, 'clone', '-q', '--no-checkout', root, room.repo);
    git(room.repo, 'fetch', '-q', root, base, sha);
    git(room.repo, 'checkout', '-q', '--detach', sha);
    git(room.repo, 'remote', 'remove', 'origin');
    git(room.repo, '-c', 'user.name=gesso', '-c', 'user.email=gesso@localhost', 'tag', '-a', 'review-proof', '-m', room.proof, sha);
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
  const done: Review = { project, base, sha, at: new Date().toISOString(), files, loosened: weaker, ...answer };
  save(done);
  return done;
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

type Change = { base: string; sha: string; files: FileChange[]; weaker: string[] };
const changeAt = (root: string, base: string, sha: string): Change => ({ base, sha, files: changesOf(root, base, sha), weaker: loosened(root, base, sha) });

const isExact = (done: Review, { files }: Change): boolean => {
  const read = new Map(done.files.map(({ file, hash }) => [file, hash]));
  return files.every(({ file, hash }) => read.get(file) === hash);
};

const contains = (root: string, sha: string, ancestor: string): boolean =>
  spawnSync('git', ['merge-base', '--is-ancestor', ancestor, sha], { cwd: root }).status === 0;

// Whether this is the reviewed work plus a small fix for what the review found. Other work in the same project isn't, nor
// is what follows once the reviewed work is on main, nor a fix that weakens a check.
const isFixed = (root: string, done: Review, { base, sha, files, weaker }: Change): boolean => {
  if (!done.findings.length || (done.landed && contains(root, base, done.landed)) || weaker.some((line) => !done.loosened.includes(line))) return false;
  const read = new Map(done.files.map(({ file, hash }) => [file, hash]));
  const same = files.some(({ file, hash }) => read.get(file) === hash);
  if (!same && !(done.base === base && contains(root, sha, done.sha))) return false;
  const lines = files.filter(({ file, hash }) => read.get(file) !== hash)
    .reduce((sum, { file, lines: all }) => sum + (read.has(file) ? sinceReview(root, done.sha, sha, file) ?? all : all), 0);
  return lines <= FIX_LINES;
};

// The review that speaks for a change. Agents share a project's reviews, so an exact match goes before a newer one.
const reviewOf = (root: string, project: string, change: Change): Review | undefined => {
  const all = reviewsOf(project);
  return all.find((done) => isExact(done, change)) ?? all.find((done) => isFixed(root, done, change));
};

export const answer = (root: string, project: string, base: string, sha: string, number: number, text: string): Finding => {
  const done = reviewOf(root, project, changeAt(root, base, sha));
  if (!done) throw new Error('No review speaks for what is committed here. Answer before you add more, or run: pnpm gesso review');
  const finding = done.findings[number - 1];
  if (!finding) throw new Error(`There is no finding ${number} in the review of ${done.sha.slice(0, 7)}.`);
  if (text.trim().length < 8) throw new Error('Say what was changed, or why it is not a problem.');
  finding.answer = text.trim();
  save(done);
  return finding;
};

// Why this change may not go to main yet, or null.
export const missing = (root: string, project: string, base: string, sha: string): string | null => {
  const change = changeAt(root, base, sha);
  if (!change.files.length) return null;
  const done = reviewOf(root, project, change);
  if (!done) return 'No fresh agent has reviewed this change. Run: pnpm gesso review';
  const open = done.findings.map((finding, index) => ({ ...finding, number: index + 1 })).filter(({ blocks, answer: said }) => blocks && !said);
  if (!open.length) return null;
  return [
    `The review of ${done.sha.slice(0, 7)} has ${open.length} blocking finding(s) without an answer:`,
    ...open.map(({ file, problem, number }) => `${number}. ${file}: ${problem}`),
    'Fix each, or say why it isn\'t a problem: pnpm gesso answer <number> "<what you did, or why not>"',
  ].join('\n');
};

// Called when a push to main is let through. GitHub can still refuse it, so isFixed looks whether main has the commit.
export const land = (root: string, project: string, base: string, sha: string): void => {
  const change = changeAt(root, base, sha);
  const done = change.files.length ? reviewOf(root, project, change) : undefined;
  if (done) save({ ...done, landed: sha });
};
