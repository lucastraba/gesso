// eslint-suppressions.json holds what a project already broke when a rule arrived. The count for a rule may only go down.
// ESLint itself suggests --suppress-all when a rule fails, and an agent that follows it hides its own new mistake.
export type Baseline = Record<string, Record<string, { count: number }>>;

export const parseBaseline = (text: string | null): Baseline => (text ? (JSON.parse(text) as Baseline) : {});

export const totals = (baseline: Baseline): Map<string, number> => {
  const sums = new Map<string, number>();
  for (const rules of Object.values(baseline)) {
    for (const [rule, { count }] of Object.entries(rules)) sums.set(rule, (sums.get(rule) ?? 0) + count);
  }
  return sums;
};

// A rule that is new here may record today's violations, but only in the change that brings it: a new gesso version.
export const growth = (before: Baseline, after: Baseline, newVersion: boolean): string[] => {
  const was = totals(before);
  return [...totals(after)]
    .filter(([rule, count]) => (was.has(rule) ? count > (was.get(rule) ?? 0) : !newVersion))
    .map(([rule, count]) => `${rule}: ${was.get(rule) ?? 0} before, ${count} now. Fix the new one instead of recording it.`);
};
