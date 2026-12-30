import tseslint from 'typescript-eslint';
const strict = tseslint.plugin.rules?.['no-floating-promises'];
const importedFrom = (scope, name) => {
    const variable = scope?.set.get(name);
    if (!variable)
        return scope?.upper ? importedFrom(scope.upper, name) : undefined;
    const [definition] = variable.defs;
    return definition?.type === 'ImportBinding' && definition.parent.type === 'ImportDeclaration' ? definition.parent.source.value : undefined;
};
// test(...), and test.skip(...) or test.only(...)
const isRunnersOwn = (node, scope) => {
    if (node.type !== 'ExpressionStatement' || node.expression.type !== 'CallExpression')
        return false;
    const { callee } = node.expression;
    const called = callee.type === 'MemberExpression' ? callee.object : callee;
    return called.type === 'Identifier' && importedFrom(scope, called.name) === 'node:test';
};
export const noFloatingPromises = {
    ...strict,
    create: (context) => strict.create(Object.create(context, {
        report: {
            value: (problem) => {
                if ('node' in problem && isRunnersOwn(problem.node, context.sourceCode.getScope(problem.node)))
                    return;
                context.report(problem);
            },
        },
    })),
};
