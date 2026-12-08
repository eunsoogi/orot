'use strict';

const {
  findAttribute,
  isRequireOf,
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
    // Namespace imports and whole-module requires, e.g. `RN.TouchableOpacity`.
    const namespaces = new Set();
    return {
      ImportDeclaration(node) {
        if (node.source.value === 'react-native' && node.importKind !== 'type')
          for (const specifier of node.specifiers)
            if (specifier.type !== 'ImportSpecifier')
              namespaces.add(specifier.local.name);
        // Aliases still match because the imported name is checked.
        for (const specifier of runtimeSpecifiers(node, 'react-native'))
          if (RAW_BUTTONS.has(keyName(specifier.imported)))
            context.report({ node: specifier, messageId: 'raw' });
      },
      VariableDeclarator(node) {
        if (!isRequireOf(node.init, 'react-native')) return;
        if (node.id.type === 'Identifier') namespaces.add(node.id.name);
        if (node.id.type !== 'ObjectPattern') return;
        for (const property of node.id.properties)
          if (
            property.type === 'Property' &&
            RAW_BUTTONS.has(keyName(property.key))
          )
            context.report({ node: property, messageId: 'raw' });
      },
      JSXOpeningElement(node) {
        const name = jsxName(node.name) || '';
        const [owner, member] = name.split('.');
        if (member && namespaces.has(owner) && RAW_BUTTONS.has(member))
          context.report({ node: node.name, messageId: 'raw' });
        if (name !== 'AppButton') return;
        const color = findAttribute(node, 'color');
        if (color) context.report({ node: color, messageId: 'raw' });
      },
    };
  },
};
