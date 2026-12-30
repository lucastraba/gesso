// typescript-eslint's rule, minus one false alarm: Node's test runner waits for a test() called straight from node:test.
// A subtest, t.test(), is not waited for, so it still counts. typescript-eslint's own exception can't tell those two apart.
import type { ESLint, Rule, Scope } from 'eslint';
import tseslint from 'typescript-eslint';

const strict = (tseslint.plugin as ESLint.Plugin).rules?.['no-floating-promises'] as Rule.RuleModule;

const importedFrom = (scope: Scope.Scope | null, name: string): unknown => {
  const variable = scope?.set.get(name);
  if (!variable) return scope?.upper ? importedFrom(scope.upper, name) : undefined;
  const [definition] = variable.defs;
  return definition?.type === 'ImportBinding' && definition.parent.type === 'ImportDeclaration' ? definition.parent.source.value : undefined;
};

// test(...), and test.skip(...) or test.only(...)
const isRunnersOwn = (node: Rule.Node, scope: Scope.Scope): boolean => {
  if (node.type !== 'ExpressionStatement' || node.expression.type !== 'CallExpression') return false;
  const { callee } = node.expression;
  const called = callee.type === 'MemberExpression' ? callee.object : callee;
  return called.type === 'Identifier' && importedFrom(scope, called.name) === 'node:test';
};

export const noFloatingPromises: Rule.RuleModule = {
  ...strict,
  create: (context) => strict.create(Object.create(context, {
    report: {
      value: (problem: Rule.ReportDescriptor) => {
        if ('node' in problem && isRunnersOwn(problem.node as Rule.Node, context.sourceCode.getScope(problem.node as Rule.Node))) return;
        context.report(problem);
      },
    },
  }) as Rule.RuleContext),
};
