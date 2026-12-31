// The review before main: a fresh agent that didn't write the code reads the change once, read-only. What it calls blocking
// is fixed or answered in writing. There is one round: small fixes after it don't start another.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { changesOf, loosened, type FileChange } from './change.ts';
import { git } from './git.ts';
import { stateDir } from './state.ts';

export type Finding = { file: string; problem: string; why: string; blocks: boolean; answer?: string };
// commit: who wrote the reviewed commit, when, and its subject. That survives a rebase, so it finds the same work again.
// commits: all of its commits, by author and time, so that later reviews of the same work are known as that (rounds.ts).
// failed: who was asked first and couldn't, with the reason.
export type Review = { project: string; sha: string; commit: string; commits?: string[]; at: string; reviewer: string; failed?: string[]; files: FileChange[]; loosened: string[]; findings: Finding[] };

// More new lines than this after a review is a change of its own.
const FIX_LINES = 150;
const SMALL_FIX = `Fixes of up to ${FIX_LINES} lines together need no new review, unless they weaken a check.`;

const folder = (project: string): string => join(stateDir(), 'reviews', project);
const fileOf = ({ project, sha }: Review): string => join(folder(project), `${sha}.json`);
const save = (review: Review): void => {
  mkdirSync(folder(review.project), { recursive: true });
  writeFileSync(fileOf(review), `${JSON.stringify(review, null, 2)}\n`);
};
// A second review of the same commit doesn't write over the first and its answers.
const setAside = (review: Review): void => {
  if (existsSync(fileOf(review))) renameSync(fileOf(review), join(folder(review.project), `${review.sha}-until-${Date.parse(review.at)}.json`));
};
// Every review there was, for counting them.
export const everyReviewOf = (project: string): Review[] => read(project, /\.json$/);
// The one that counts for each commit. What was set aside decides nothing any more, whatever its time says.
export const reviewsOf = (project: string): Review[] => read(project, /^[^-]+\.json$/);
const read = (project: string, names: RegExp): Review[] => {
  if (!existsSync(folder(project))) return [];
  return readdirSync(folder(project)).filter((name) => names.test(name)).map((name) => JSON.parse(readFileSync(join(folder(project), name), 'utf8')) as Review)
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

// Chosen on 31 Dec 2026 by numbers: five real changes, two reviews each per wording, and two other readers who judged every
// finding without knowing where it came from. "No findings is a fine answer" made a reviewer stop after three findings, and
// it saw 42% of what both readers called important. Asking for everything found 73% and blocked on twice as much that
// wasn't. This wording found 85% and blocks about as often as the first (3.2 a review, it was 2.8).
export const brief = (base: string, sha: string, weaker: string[]): string => [
  `Code review of one change in this repository: git diff ${base} ${sha}. You did not write it. Read-only: no edits, no git writes, no comments anywhere.`,
  'First run: git show --no-patch review-proof. Put the word in its message in "proof": it shows that you could read this repository. If the command fails, leave "proof" empty.',
  'Read CLAUDE.md or AGENTS.md if there is one, the changed code, and what calls it. Correctness first, then data loss, security, and tests that are missing or can\'t fail.',
  'This is the only round, so list every defect you can confirm, not only the first ones. Read every changed file to its end before you answer. When you find one, look for the same kind of mistake in the rest of the change and list each place.'
  + ' A complete list is not a reason to block more: most findings don\'t. Set "blocks" to true only when an ordinary day\'s use leads to the defect and it costs the person something, and name that case in "why". These are one person\'s own tools.'
  + ' What never blocks: style, wording, a gap in the tests or the documents by itself, a case that needs a coincidence (two devices at the same moment, another program failing first, a name changed in between), and a way around a check that somebody would have to take on purpose. Report those when they are worth a line, with "blocks" false.',
  weaker.length
    ? `This change makes the checks weaker in these ways. Judge each one: is it needed, and does its written reason hold? One that only makes a failing check pass blocks.\n${weaker.map((line) => `- ${line}`).join('\n')}`
    : '',
].filter(Boolean).join('\n\n');

type Answer = { reviewer: string; failed: string[]; findings: Finding[] };

// A sandbox that can't start a command still lets a model answer "no findings" (Codex on Linux, 2026-12-30), so the word
// it could only have read from the repository has to come back.
const parse = (text: string, proof: string): Finding[] => {
  const { findings, proof: said } = JSON.parse(text) as { findings?: unknown; proof?: unknown };
  if (!Array.isArray(findings)) throw new Error('the reviewer gave no list of findings');
  if (typeof said !== 'string' || !said.includes(proof)) throw new Error('the reviewer could not read the repository');
  return findings as Finding[];
};

// Agents' shells often lack the folder a model's command is in: on my server, codex sits with Homebrew.
const PLACES = [join(homedir(), '.local/bin'), '/home/linuxbrew/.linuxbrew/bin', '/opt/homebrew/bin', '/usr/local/bin'];
const find = (program: string): string | null =>
  [...(process.env.PATH ?? '').split(delimiter), ...PLACES].map((place) => join(place, program)).find((path) => existsSync(path)) ?? null;

type Room = { repo: string; schema: string; out: string; text: string; proof: string };
type Reviewer = { name: string; read: (room: Room) => Finding[] };

const start = (program: string, args: string[], { repo, text }: Room): string => {
  const path = program.includes('/') ? program : find(program);
  if (!path) throw new Error(`${program} isn't installed here`);
  const run = spawnSync(path, args, { cwd: repo, input: text, encoding: 'utf8', timeout: 900_000, maxBuffer: 1 << 28 });
  if (run.status !== 0) throw new Error([run.stderr || run.stdout, run.error?.message].filter(Boolean).join('\n').trim().slice(-400) || `exit ${run.status}`);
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

// Both leave the machine's own settings out: one machine's Codex pointed at a model that had been retired, and Claude's settings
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
    const failed: string[] = [];
    for (const { name, read } of reviewers()) {
      try {
        return { reviewer: name, failed, findings: read(room) };
      } catch (error) {
        failed.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    throw new Error(`Nobody could review this, so it counts as not reviewed.\n${failed.join('\n')}`);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
};

const commitsIn = (root: string, range: string): string[] => git(root, 'log', '--format=%ae %at %s', range).split('\n').filter(Boolean);

export const review = (root: string, project: string, base: string, sha: string): Review | null => {
  const files = changesOf(root, base, sha);
  if (!files.length) return null;
  const weaker = loosened(root, base, sha);
  const answer = ask(root, base, sha, brief(base, sha, weaker));
  const commits = git(root, 'log', '--format=%ae %at', `${base}..${sha}`).split('\n').filter(Boolean);
  const done: Review = { project, sha, commit: commitsIn(root, `${sha}^!`)[0] ?? sha, commits, at: new Date().toISOString(), files, loosened: weaker, ...answer };
  setAside(done);
  save(done);
  return done;
};

// The first choice failed about sixty times in a row and nobody noticed, because the second one's review looked the same
// (31 Dec 2026).
const instead = ({ reviewer, failed = [] }: Review): string | null => (failed.length
  ? `!! ${failed.map((line) => line.split(':')[0]).join(' and ').toUpperCase()} DID NOT REVIEW THIS, ${reviewer} did instead. Find out why before the next one:\n   ${failed.join('\n').replaceAll('\n', '\n   ')}`
  : null);

// Of 131 second and later reviews, 78 were of a small fix that needed none: agents asked again until nothing was found
// (31 Dec 2026).
const next = ({ findings }: Review): string => {
  if (!findings.length) return 'This can go to main as it is.';
  const open = findings.filter(({ blocks, answer: said }) => blocks && !said).length;
  const rest = findings.some(({ blocks }) => !blocks);
  return [
    open ? `What BLOCKS needs an answer, a fixed one too (${open} open): pnpm gesso answer <number> "<what you did, or why not>"` : 'Nothing holds this back from main.',
    ...(rest ? ['What doesn\'t block is for you to weigh: fix what is worth it now, leave the rest. It needs no answer.'] : []),
    `Then push. ${SMALL_FIX}`,
  ].join('\n');
};

export const describe = (done: Review): string => {
  const { findings, loosened: weaker, sha, reviewer } = done;
  const warning = instead(done);
  const list = findings.map(({ file, problem, why, blocks, answer: said }, index) =>
    `${index + 1}. ${blocks ? 'BLOCKS ' : ''}${file}: ${problem}\n   ${why}${said ? `\n   Answered: ${said}` : ''}`);
  return [
    `Review of ${sha.slice(0, 7)} by ${reviewer}: ${findings.length} findings, ${findings.filter((finding) => finding.blocks).length} blocking${weaker.length ? `, ${weaker.length} ways the checks got weaker` : ''}.`,
    ...list,
    '',
    next(done),
    // Last, because the end is what is left on the screen.
    ...(warning ? ['', warning] : []),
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

// What is different between the reviewed change and this one, a file that was left out again included.
const differs = (done: Review, { files }: Change): FileChange[] => {
  const read = new Map(done.files.map(({ file, hash }) => [file, hash]));
  const now = new Set(files.map(({ file }) => file));
  return [...files.filter(({ file, hash }) => read.get(file) !== hash), ...done.files.filter(({ file }) => !now.has(file))];
};

// Whether the review still holds: nothing changed since, or only a small fix for what it found.
const holds = (root: string, done: Review, change: Change): boolean => {
  const changed = differs(done, change);
  if (!changed.length) return true;
  if (!done.findings.length || change.weaker.some((line) => !done.loosened.includes(line))) return false;
  const read = new Set(done.files.map(({ file }) => file));
  return changed.reduce((sum, { file, lines }) => sum + (read.has(file) ? sinceReview(root, done.sha, change.sha, file) ?? lines : lines), 0) <= FIX_LINES;
};

// The newest review of this work. The commit it read has to be among the ones that aren't on main yet, so neither other
// work nor what comes after the push can borrow it.
const reviewOf = (root: string, project: string, change: Change): Review | undefined => {
  const waiting = new Set(commitsIn(root, `${change.base}..${change.sha}`));
  const newest = reviewsOf(project).find(({ commit }) => waiting.has(commit));
  return newest && holds(root, newest, change) ? newest : undefined;
};

// The review that still speaks for this, so that nobody asks for another one after a small fix.
export const current = (root: string, project: string, base: string, sha: string): Review | undefined => {
  const change = changeAt(root, base, sha);
  return change.files.length ? reviewOf(root, project, change) : undefined;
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
    `What doesn't block needs no answer. ${SMALL_FIX}`,
  ].join('\n');
};

// Said again with the push, when the review that lets it through wasn't made by the first choice.
export const secondChoice = (root: string, project: string, base: string, sha: string): string | null => {
  const change = changeAt(root, base, sha);
  const done = change.files.length ? reviewOf(root, project, change) : undefined;
  return done ? instead(done) : null;
};
