'use strict';

const {
  findAttribute,
  jsxName,
  keyName,
  runtimeSpecifiers,
} = require('../lib/ast');

const RAW_BUTTONS = new Set([
  'Button',
  'TouchableOpacity',
  'TouchableHighlight',
  'TouchableWithoutFeedback',
]);

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require AppButton variants instead of raw React Native buttons',
    },
    schema: [],
    messages: {
      raw: 'react-native의 원시 Button/Touchable* 또는 <AppButton color=...> 직접 지정을 사용할 수 없습니다. 최소 44pt/48pt 터치 타겟과 다크 모드·busy 상태를 보장하는 AppButton(variant="primary" | "secondary" | "neutral" | "list" | "text" | "destructive" | "cancel") 또는 accessibilityRole을 갖춘 Pressable을 사용하세요.',
    },
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        for (const specifier of runtimeSpecifiers(node, 'react-native'))
          if (RAW_BUTTONS.has(keyName(specifier.imported)))
            context.report({ node: specifier, messageId: 'raw' });
      },
      JSXOpeningElement(node) {
        if (jsxName(node.name) !== 'AppButton') return;
        const color = findAttribute(node, 'color');
        if (color) context.report({ node: color, messageId: 'raw' });
      },
    };
  },
};
