import { homedir } from 'node:os';
import { join } from 'node:path';

// Push records and reviews, on the machine they happened on.
export const stateDir = (): string => process.env.GESSO_STATE ?? join(homedir(), '.local/state/gesso');
export const pushLog = (): string => join(stateDir(), 'push.jsonl');
