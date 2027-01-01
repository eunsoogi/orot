'use strict';

const {
  accessPath,
  allowSchema,
  isAllowedFile,
  resolveValue,
  samePath,
} = require('../lib/moduleAccess');

/**
 * Return true when a value is written out as exactly two buttons. Spread or computed lists have
 * no provable length and usually offer choices, so they are not reported.
 */
function isButtonPair(node, scope) {
  const value = resolveValue(node, scope);
  if (!value) return false;
  if (value.type === 'ConditionalExpression')
    return (
      isButtonPair(value.consequent, scope) ||
      isButtonPair(value.alternate, scope)
    );
  if (value.type === 'LogicalExpression')
    return isButtonPair(value.left, scope) || isButtonPair(value.right, scope);
  return (
    value.type === 'ArrayExpression' &&
    value.elements.length === 2 &&
    value.elements.every(element => element && element.type !== 'SpreadElement')
  );
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Ask for confirmation through the shared dialog helper',
    },
    schema: allowSchema,
    messages: {
      pair: '확인·취소 두 버튼을 Alert.alert로 직접 띄우지 마세요. apps/mobile/src/ui/confirmDialog.ts의 confirmDialog를 사용하고, 버튼을 누른 순간 동기로 처리해야 하면 같은 파일의 presentConfirmation을 사용하세요. 버튼이 하나인 안내와 셋 이상인 선택은 그대로 둘 수 있습니다.',
    },
  },
  create(context) {
    if (isAllowedFile(context)) return {};
    return {
      CallExpression(node) {
        const scope = context.sourceCode.getScope(node);
        if (
          samePath(accessPath(node.callee, scope), [
            'react-native',
            'Alert',
            'alert',
          ]) &&
          isButtonPair(node.arguments[2], scope)
        )
          context.report({ node, messageId: 'pair' });
      },
    };
  },
};
