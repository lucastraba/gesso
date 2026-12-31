import { homedir } from 'node:os';
import { join } from 'node:path';
// Push records and reviews, on the machine they happened on.
export const stateDir = () => process.env.GESSO_STATE ?? join(homedir(), '.local/state/gesso');
export const pushLog = () => join(stateDir(), 'push.jsonl');
