'use strict';

const {
  attributeExpression,
  findAttribute,
  hasSpread,
  jsxName,
} = require('../lib/ast');

/** Shorthand or a literal `true`/`false` must match the expected boolean. */
function isLiteralBoolean(attribute, expected) {
  if (!attribute) return false;
  if (!attribute.value) return expected === true;
  const expression = attributeExpression(attribute);
  return expression.type === 'Literal' && expression.value === expected;
}

/** An expression counts only when every outcome is a role: not empty, null or undefined. */
function isRoleValue(expression) {
  if (!expression || expression.type === 'JSXEmptyExpression') return false;
  if (expression.type === 'Identifier') return expression.name !== 'undefined';
  if (expression.type === 'UnaryExpression')
    return expression.operator !== 'void';
  if (expression.type === 'Literal')
    return (
      typeof expression.value === 'string' && expression.value.trim() !== ''
    );
  if (expression.type === 'TemplateLiteral')
    return (
      expression.expressions.length > 0 ||
      expression.quasis[0].value.cooked.trim() !== ''
    );
  if (expression.type === 'ConditionalExpression')
    return (
      isRoleValue(expression.consequent) && isRoleValue(expression.alternate)
    );
  // `cond && 'button'` can yield no role; `role ?? 'button'` always has one.
  if (expression.type === 'LogicalExpression')
    return expression.operator !== '&&' && isRoleValue(expression.right);
  return true;
}

function hasRoleValue(attribute) {
  if (!attribute || !attribute.value) return false;
  return isRoleValue(attributeExpression(attribute));
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Require an accessibility role on Pressable elements',
    },
    schema: [],
    messages: {
      role: '<Pressable> 요소에는 VoiceOver 역할 안내를 위해 accessibilityRole(예: "button", "link", "checkbox", "radio") 또는 role이 필요합니다. 내부 자식이 접근성을 소유할 때는 accessible={false}를 명시하세요.',
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (jsxName(node.name) !== 'Pressable') return;
        if (hasSpread(node)) return;
        if (
          hasRoleValue(findAttribute(node, 'accessibilityRole')) ||
          hasRoleValue(findAttribute(node, 'role'))
        )
          return;
        if (isLiteralBoolean(findAttribute(node, 'accessible'), false)) return;
        if (
          isLiteralBoolean(
            findAttribute(node, 'accessibilityElementsHidden'),
            true,
          )
        )
          return;
        context.report({ node, messageId: 'role' });
      },
    };
  },
};
