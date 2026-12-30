// A server that listens on every address. nyx has a public IP, so there that means the whole internet.
// The quiet form is the common one: listen(port) with no address listens everywhere too.
import type { Rule } from 'eslint';

// eslint-disable-next-line gesso/no-public-bind -- the rule has to name what it looks for
const EVERYWHERE = new Set(['0.0.0.0', '::']);

export const noPublicBind: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    docs: { description: 'Servers name the address they listen on, and never every address.' },
    messages: {
      everywhere: "'{{address}}' listens on every address, the public one included. Use '127.0.0.1' behind tailscale serve, or the Tailscale IP.",
      unnamed: "listen() without an address listens on every address, the public one included. Pass '127.0.0.1' after the port.",
    },
  },
  create: (context) => ({
    Literal(node) {
      if (typeof node.value !== 'string' || !EVERYWHERE.has(node.value)) return;
      // Comparing with the address is how a guard looks for it.
      if (node.parent.type === 'BinaryExpression' || node.parent.type === 'SwitchCase') return;
      context.report({ node, messageId: 'everywhere', data: { address: node.value } });
    },
    CallExpression(node) {
      const { callee, arguments: [first, second] } = node;
      if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier' || callee.property.name !== 'listen') return;
      // listen({ port, host }), listen('/run/x.sock') and listen(...args) are read by other means, or not at all.
      if (!first || first.type === 'ObjectExpression' || first.type === 'SpreadElement' || first.type === 'TemplateLiteral') return;
      if (first.type === 'Literal' && typeof first.value === 'string') return;
      if (first.type === 'ArrowFunctionExpression' || first.type === 'FunctionExpression') return;
      const isCallback = second?.type === 'ArrowFunctionExpression' || second?.type === 'FunctionExpression';
      if (!second || isCallback) context.report({ node, messageId: 'unnamed' });
    },
  }),
};
