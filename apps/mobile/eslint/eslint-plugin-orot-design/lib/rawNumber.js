'use strict';

const { attributeExpression, keyName } = require('./ast');

/** Return the static number of a literal, a negated literal, or arithmetic built only from them. */
function staticNumber(node) {
  if (!node) return undefined;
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
        const value = staticNumber(valueNode);
        if (value === undefined || (allowZero && value === 0)) return;
        context.report({
          node: valueNode,
          messageId: 'raw',
          data: { prop, value: String(value) },
        });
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
