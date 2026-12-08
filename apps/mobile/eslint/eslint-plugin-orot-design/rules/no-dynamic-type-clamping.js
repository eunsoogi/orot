'use strict';

const { attributeExpression, keyName, unwrap } = require('../lib/ast');

const MINIMUM_MULTIPLIER = 2;

/** Wrapper components may forward the caller's own Dynamic Type props unchanged. */
function isPassThrough(node, propName) {
  if (node.type === 'Identifier') return node.name === propName;
  return (
    node.type === 'MemberExpression' &&
    !node.computed &&
    keyName(node.property) === propName
  );
}

/** Return true when a static falsy value can reach `allowFontScaling`. */
function disablesScaling(node) {
  const value = unwrap(node);
  if (!value) return false;
  if (value.type === 'Literal') return !value.value;
  if (value.type === 'UnaryExpression' && value.operator === '!')
    return value.argument.type === 'Literal' && Boolean(value.argument.value);
  if (value.type === 'ConditionalExpression')
    return (
      disablesScaling(value.consequent) || disablesScaling(value.alternate)
    );
  return false;
}

/** Return true unless every branch is undefined, a pass-through, or a literal of at least 2. */
function clampsScaling(node) {
  const value = unwrap(node);
  if (!value) return false;
  if (value.type === 'Literal')
    return typeof value.value !== 'number' || value.value < MINIMUM_MULTIPLIER;
  if (value.type === 'Identifier' && value.name === 'undefined') return false;
  if (isPassThrough(value, 'maxFontSizeMultiplier')) return false;
  if (value.type === 'ConditionalExpression')
    return clampsScaling(value.consequent) || clampsScaling(value.alternate);
  return true;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow disabling or clamping Dynamic Type below 200%',
    },
    schema: [],
    messages: {
      clamp:
        'Dynamic Type 확대를 끄거나(allowFontScaling={false}) 2.0 미만(maxFontSizeMultiplier < 2)으로 제한할 수 없습니다. 줄바꿈·flexShrink·minWidth: 0으로 레이아웃을 대응하고, 불가피한 원형/32pt+ 대형 디스플레이 예외는 대체 접근성 근거를 eslint-disable 주석으로 명시하세요.',
    },
  },
  create(context) {
    return {
      JSXAttribute(node) {
        const name = keyName(node.name);
        if (name !== 'allowFontScaling' && name !== 'maxFontSizeMultiplier')
          return;
        const expression = attributeExpression(node);
        if (!expression) return;
        if (name === 'allowFontScaling' && isPassThrough(expression, name))
          return;
        const violates =
          name === 'allowFontScaling'
            ? disablesScaling(expression)
            : clampsScaling(expression);
        if (violates) context.report({ node, messageId: 'clamp' });
      },
    };
  },
};
