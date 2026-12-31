// How many tests really passed, read from what the runner printed. An exit code of 0 is no proof: one project's full check left
// out 336 Python tests and said it passed, and another's `pnpm test` ran none of its 420 for nine days.
const sum = (output: string, pattern: RegExp): number | null => {
  const found = [...output.matchAll(pattern)];
  return found.length ? found.reduce((total, match) => total + Number(match[1]), 0) : null;
};

export const countPassed = (raw: string): number | null => {
   
  const output = raw.replace(/\u001b\[[0-9;]*m/g, '');
  const counts = [
    sum(output, /^(?:ℹ|#) pass (\d+)$/gm), // node --test
    sum(output, /^\W*Tests\s+(?:\d+ failed \| )?(\d+) passed/gm), // vitest
    sum(output, /(\d+) passed\b.* in [\d.]+s/g), // pytest
    sum(output, /^Ran (\d+) tests? in /gm), // unittest
    sum(output, /^(\d+) of \d+ passed$/gm), // a script of one's own, such as one that looks at a page in a browser
  ].filter((count) => count !== null);
  return counts.length ? counts.reduce((a, b) => a + b, 0) : null;
};
