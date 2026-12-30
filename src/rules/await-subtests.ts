// A subtest nobody waits for: t.test() inside a test. The outer test can end, and clean up, while the inner one still runs.
// lint.ts lets the runner's own top-level test() go unawaited, and types can't tell the two apart.
import type { Rule, Scope } from 'eslint';

const isParameter = (scope: Scope.Scope | null, name: string): boolean => {
  const variable = scope?.set.get(name);
  if (variable) return variable.defs.some((definition) => definition.type === 'Parameter');
  return scope?.upper ? isParameter(scope.upper, name) : false;
};

export const awaitSubtests: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    docs: { description: 'A test waits for the subtests it starts.' },
    messages: { unawaited: 'The outer test can end before this subtest does. Put await in front of it.' },
  },
  create: (context) => ({
    ExpressionStatement(node) {
      if (node.expression.type !== 'CallExpression') return;
      const { callee } = node.expression;
      // t.test(...), or test(...) taken out of the context: ({ test }) => ...
      const isMember = callee.type === 'MemberExpression' && callee.property.type === 'Identifier' && callee.property.name === 'test';
      const from = isMember ? callee.object : callee;
      if (from.type !== 'Identifier' || (!isMember && from.name !== 'test')) return;
      if (isParameter(context.sourceCode.getScope(node), from.name)) context.report({ node, messageId: 'unawaited' });
    },
  }),
};
