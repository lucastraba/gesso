// gesso.json, the one file that says what a project is. Projects differ by kind and by what they run, never by how strict.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const KINDS = ['node', 'vue', 'python'];
const SHIPS = ['main', 'pull-request'];
const KEYS = new Set(['$schema', 'kinds', 'ships', 'public', 'live', 'lint', 'types', 'tests', 'steps', 'needs', 'reminders']);
const strings = (value, where) => {
    if (value === undefined)
        return [];
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string'))
        throw new Error(`gesso.json: ${where} must be a list of strings`);
    return value;
};
const steps = (value, where) => {
    if (value === undefined)
        return [];
    if (!Array.isArray(value))
        throw new Error(`gesso.json: ${where} must be a list`);
    for (const item of value) {
        if (typeof item?.name !== 'string' || typeof item?.run !== 'string')
            throw new Error(`gesso.json: every entry in ${where} needs a name and a run`);
        if (item.quick !== undefined && typeof item.quick !== 'boolean')
            throw new Error(`gesso.json: quick in ${where} must be true or false`);
    }
    return value;
};
const reminders = (value) => {
    if (value === undefined)
        return [];
    if (!Array.isArray(value))
        throw new Error('gesso.json: reminders must be a list');
    return value.map((item) => {
        const { files, say, ...rest } = item ?? {};
        const odd = Object.keys(rest);
        if (odd.length)
            throw new Error(`gesso.json: unknown ${odd.join(', ')} in reminders`);
        const patterns = strings(files, 'files in reminders');
        if (!patterns.length || typeof say !== 'string' || !say.trim())
            throw new Error('gesso.json: every entry in reminders needs files and a say');
        return { files: patterns, say };
    });
};
const live = (value) => {
    if (value === undefined)
        return [];
    if (!Array.isArray(value))
        throw new Error('gesso.json: live must be a list');
    return value.map((item) => {
        const { on, what, when, ...rest } = item ?? {};
        const isWhole = [on, what, when].every((text) => typeof text === 'string' && text.trim()) && !Object.keys(rest).length;
        if (!isWhole)
            throw new Error('gesso.json: every entry in live needs on (which machine), what (runs there) and when (a push reaches it), and nothing else');
        return { on, what, when };
    });
};
export const parseConfig = (text) => {
    const raw = JSON.parse(text);
    const unknown = Object.keys(raw).filter((key) => !KEYS.has(key));
    if (unknown.length)
        throw new Error(`gesso.json: unknown ${unknown.join(', ')}`);
    const kinds = strings(raw.kinds, 'kinds');
    const strange = kinds.filter((kind) => !KINDS.includes(kind));
    if (!kinds.length || strange.length)
        throw new Error(`gesso.json: kinds must be some of ${KINDS.join(', ')}`);
    const ships = SHIPS.find((way) => way === raw.ships);
    if (!ships)
        throw new Error('gesso.json: ships must say how a change reaches main: "main" (pushed there) or "pull-request"');
    if (raw.public !== undefined && typeof raw.public !== 'boolean')
        throw new Error('gesso.json: public must be true or false');
    const lint = (raw.lint ?? {});
    const odd = Object.keys(lint).filter((key) => !['ignore', 'typed', 'pages'].includes(key));
    if (odd.length)
        throw new Error(`gesso.json: unknown lint.${odd.join(', lint.')}`);
    const tests = steps(raw.tests, 'tests').map((step) => {
        if (step.quick !== undefined)
            throw new Error('gesso.json: a push never waits for tests, so quick belongs under steps');
        if (!Number.isInteger(step.atLeast) || step.atLeast < 1)
            throw new Error(`gesso.json: tests "${step.name}" needs atLeast, the fewest tests that must pass`);
        return step;
    });
    return {
        kinds: kinds,
        ships,
        public: raw.public,
        live: live(raw.live),
        lint: { ignore: strings(lint.ignore, 'lint.ignore'), typed: strings(lint.typed, 'lint.typed'), pages: strings(lint.pages, 'lint.pages') },
        types: strings(raw.types, 'types'),
        tests,
        steps: steps(raw.steps, 'steps'),
        needs: strings(raw.needs, 'needs'),
        reminders: reminders(raw.reminders),
    };
};
export const hasConfig = (root) => existsSync(join(root, 'gesso.json'));
export const readConfig = (root) => parseConfig(readFileSync(join(root, 'gesso.json'), 'utf8'));
