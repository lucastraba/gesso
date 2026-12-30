export const parseBaseline = (text) => (text ? JSON.parse(text) : {});
export const totals = (baseline) => {
    const sums = new Map();
    for (const rules of Object.values(baseline)) {
        for (const [rule, { count }] of Object.entries(rules))
            sums.set(rule, (sums.get(rule) ?? 0) + count);
    }
    return sums;
};
// A rule that is new here may record today's violations, but only in the change that brings it: a new gesso version.
export const growth = (before, after, newVersion) => {
    const was = totals(before);
    return [...totals(after)]
        .filter(([rule, count]) => (was.has(rule) ? count > (was.get(rule) ?? 0) : !newVersion))
        .map(([rule, count]) => `${rule}: ${was.get(rule) ?? 0} before, ${count} now. Fix the new one instead of recording it.`);
};
