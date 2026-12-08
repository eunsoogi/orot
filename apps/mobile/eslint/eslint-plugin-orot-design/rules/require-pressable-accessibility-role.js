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
          findAttribute(node, 'accessibilityRole') ||
          findAttribute(node, 'role')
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
