import { spawnSync } from 'node:child_process';
export const git = (root, ...args) => {
    // Names with accents come back as they are, not as "ni\\303\\261o.md".
    const run = spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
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
