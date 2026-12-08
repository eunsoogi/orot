'use strict';

const {
  attributeExpression,
  isStylePropName,
  isStyleSheetCreate,
  keyName,
  propertyKey,
  unwrap,
} = require('./ast');
const { STYLE_KEYS } = require('./styleKeys');

// `ViewStyle`, `TextStyle`, `StyleProp<...>` and similar type names mark a style value.
const STYLE_TYPE = /Style(?:Prop)?\b|\bStyleProp\b/;

/**
 * Return true when an object literal is a style: every key is a React Native style property,
 * or the object sits in StyleSheet.create, a style JSX prop, or a value typed as a style.
 * A sort order such as `{ similar: 2, gap: 3 }` is neither, so its numbers are not spacing.
 */
function isStyleObject(object, sourceCode) {
  const keys = object.properties
    .filter(property => property.type === 'Property')
    .map(propertyKey);
  if (keys.every(key => STYLE_KEYS.has(key))) return true;
  for (let node = object.parent; node; node = node.parent) {
    if (node.type === 'CallExpression' && isStyleSheetCreate(node)) return true;
    if (node.type === 'JSXAttribute')
      return isStylePropName(keyName(node.name));
    const annotation =
      node.type === 'VariableDeclarator'
        ? node.id.typeAnnotation
        : [
              'TSAsExpression',
              'TSSatisfiesExpression',
              'TSTypeAssertion',
            ].includes(node.type)
          ? node.typeAnnotation
          : undefined;
    if (annotation && STYLE_TYPE.test(sourceCode.getText(annotation)))
      return true;
  }
  return false;
}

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
          if (
            node.parent.type === 'ObjectExpression' &&
            isStyleObject(node.parent, context.getSourceCode())
          )
            check(node, propertyKey(node), node.value);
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
