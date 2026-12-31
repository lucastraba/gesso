// What a push to main changes where the project runs, and whether the folder there can follow by itself. Said, never enforced:
// the push is right either way, and somebody has to know that the running copy isn't it yet.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import type { Live } from './config.ts';
import { git, gitElsewhere } from './git.ts';

const inTheWay = (root: string, folder: string, sha: string): string | null => {
  const branch = gitElsewhere(folder, 'branch', '--show-current');
  if (!/^(main|master)$/.test(branch)) return `it is on ${branch ? `the branch ${branch}` : 'no branch'}`;
  const head = gitElsewhere(folder, 'rev-parse', 'HEAD');
  if (spawnSync('git', ['merge-base', '--is-ancestor', head, sha], { cwd: root }).status !== 0) return "it has commits that this push doesn't have";
  const coming = new Set(git(root, 'diff', '--name-only', '-z', '--no-renames', head, sha).split('\0').filter(Boolean));
  const edited = gitElsewhere(folder, 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=all').split('\0').map((line) => line.slice(3));
  // Git doesn't replace a file with a folder of the same name, nor the other way round, while somebody's work is in there.
  const folders = new Set([...coming].flatMap((file) => file.split('/').slice(0, -1).map((_, depth, parts) => parts.slice(0, depth + 1).join('/'))));
  const isInTheWay = (file: string): boolean => coming.has(file) || folders.has(file) || file.split('/').some((_, depth, parts) => coming.has(parts.slice(0, depth).join('/')));
  const [first, ...others] = edited.map((file) => file.replace(/\/$/, '')).filter((file) => file && isInTheWay(file));
  return first ? `it has uncommitted edits in ${first}${others.length ? ` and ${others.length} more` : ''}, which this push changes` : null;
};

export const goesLive = (root: string, project: string, sha: string, live: Live[]): string[] => {
  const said = live.map(({ on, what, when }) => `Live on ${on}: ${what}. This push reaches it ${when}.`);
  const folder = join(homedir(), 'repos', project);
  if (!live.some(({ on }) => on === hostname().split('.')[0]) || !existsSync(folder)) return said;
  try {
    const why = inTheWay(root, folder, sha);
    return why ? [...said, `But ${folder} can't move forward by itself: ${why}.`] : said;
  } catch (error) {
    return [...said, `Whether ${folder} can move forward by itself could not be seen: ${String(error).split('\n')[0]}`];
  }
};
