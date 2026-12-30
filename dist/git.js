import { spawnSync } from 'node:child_process';
export const git = (root, ...args) => {
    const run = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
    if (run.status !== 0)
        throw new Error(`git ${args.join(' ')}: ${run.stderr.trim()}`);
    return run.stdout.trimEnd();
};
// A file as it was in a commit, or null when it wasn't there.
export const fileAt = (root, commit, path) => {
    if (!git(root, 'ls-tree', '--name-only', commit, '--', path))
        return null;
    return git(root, 'show', `${commit}:${path}`);
};
