// pkill and killall match by name. On 2026-12-12 one such pattern matched the live k-twitch hub and took it down.
import type { Rule } from 'eslint';

const RUNNERS = new Set(['exec', 'execSync', 'execFile', 'execFileSync', 'spawn', 'spawnSync']);
const BY_NAME = /(?:^|[\s;&|(])(?:pkill|killall)\b(?![^;&|]*\s-P\b)/;

export const noKillByName: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    docs: { description: 'Processes are stopped by the PID that was kept, never by a name pattern.' },
    messages: { byName: 'This stops every process whose name matches, live services included. Keep the PID when you start it, and stop that.' },
  },
  create: (context) => ({
    CallExpression(node) {
      const { callee } = node;
      const name = callee.type === 'Identifier' ? callee.name
        : callee.type === 'MemberExpression' && callee.property.type === 'Identifier' ? callee.property.name : '';
      if (!RUNNERS.has(name)) return;
      const parts = node.arguments.flatMap((argument) => (argument.type === 'ArrayExpression' ? argument.elements : [argument]));
      for (const part of parts) {
        const text = part?.type === 'Literal' ? String(part.value)
          : part?.type === 'TemplateLiteral' ? part.quasis.map((quasi) => quasi.value.raw).join(' ') : '';
        if (part && BY_NAME.test(text)) context.report({ node: part, messageId: 'byName' });
      }
    },
  }),
};
