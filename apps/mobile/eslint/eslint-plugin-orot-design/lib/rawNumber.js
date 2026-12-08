'use strict';

const { attributeExpression, keyName, unwrap } = require('./ast');

/** Return the static number of a literal, a negated literal, or arithmetic built only from them. */
function staticNumber(input) {
  if (!input) return undefined;
  const node = unwrap(input);
  if (node.type === 'Literal')
    return typeof node.value === 'number' ? node.value : undefined;
  if (node.type === 'UnaryExpression' && ['-', '+'].includes(node.operator)) {
    const value = staticNumber(node.argument);
    if (value === undefined) return undefined;
    return node.operator === '-' ? -value : value;
  }
  if (
    node.type === 'BinaryExpression' &&
    ['+', '-', '*', '/'].includes(node.operator)
  ) {
    const left = staticNumber(node.left);
    const right = staticNumber(node.right);
    if (left === undefined || right === undefined) return undefined;
    if (node.operator === '+') return left + right;
    if (node.operator === '-') return left - right;
    if (node.operator === '*') return left * right;
    return left / right;
  }
  return undefined;
}

/** Value nodes that can reach the style slot: both branches of a conditional and logical fallbacks. */
function candidates(input) {
  const node = unwrap(input);
  if (node.type === 'ConditionalExpression')
    return [...candidates(node.consequent), ...candidates(node.alternate)];
  if (node.type === 'LogicalExpression')
    return [...candidates(node.left), ...candidates(node.right)];
  return [node];
}

/**
 * Build a rule that rejects raw numbers in style properties (and matching JSX props).
 * Identifier-based expressions such as `size / 2` or `-appSpacing.xl` stay allowed.
 */
function createRawNumberRule({
  description,
  isKey,
  allowZero,
  jsxProps,
  message,
}) {
  return {
    meta: {
      type: 'suggestion',
      docs: { description },
      schema: [],
      messages: { raw: message },
    },
    create(context) {
      function check(node, prop, valueNode) {
        if (!valueNode || !isKey(prop)) return;
        for (const candidate of candidates(valueNode)) {
          const value = staticNumber(candidate);
          if (value === undefined || (allowZero && value === 0)) continue;
          context.report({
            node: candidate,
            messageId: 'raw',
            data: { prop, value: String(value) },
          });
        }
      }
      const listeners = {
        Property(node) {
          if (!node.computed) check(node, keyName(node.key), node.value);
        },
      };
      if (jsxProps)
        listeners.JSXAttribute = node => {
          const prop = keyName(node.name);
          if (jsxProps.has(prop)) check(node, prop, attributeExpression(node));
        };
      return listeners;
    },
  };
}

module.exports = { createRawNumberRule, staticNumber };
