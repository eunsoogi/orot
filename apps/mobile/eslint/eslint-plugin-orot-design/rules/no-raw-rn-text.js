'use strict';

const { keyName, runtimeSpecifiers } = require('../lib/ast');

function isReactNativeRequire(node) {
  return (
    node &&
    node.type === 'CallExpression' &&
    keyName(node.callee) === 'require' &&
    node.arguments.length === 1 &&
    node.arguments[0].value === 'react-native'
  );
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Require AppText instead of the raw React Native Text',
    },
    schema: [],
    messages: {
      raw: 'react-native의 원시 Text를 직접 import하지 마세요. 다크 모드에서 기본 검정(#000000)으로 글자가 사라집니다. apps/mobile/src/layout/AppText.tsx의 AppText(또는 import { AppText as Text })를 사용하세요.',
    },
  },
  create(context) {
    const namespaces = new Set();
    return {
      ImportDeclaration(node) {
        if (
          node.source.value === 'react-native' &&
          node.importKind !== 'type'
        ) {
          for (const specifier of node.specifiers)
            if (specifier.type !== 'ImportSpecifier')
              namespaces.add(specifier.local.name);
        }
        for (const specifier of runtimeSpecifiers(node, 'react-native'))
          if (keyName(specifier.imported) === 'Text')
            context.report({ node: specifier, messageId: 'raw' });
      },
      VariableDeclarator(node) {
        if (!isReactNativeRequire(node.init)) return;
        if (node.id.type === 'Identifier') namespaces.add(node.id.name);
        if (node.id.type !== 'ObjectPattern') return;
        for (const property of node.id.properties)
          if (property.type === 'Property' && keyName(property.key) === 'Text')
            context.report({ node: property, messageId: 'raw' });
      },
      JSXMemberExpression(node) {
        if (
          node.object.type === 'JSXIdentifier' &&
          namespaces.has(node.object.name) &&
          node.property.name === 'Text'
        )
          context.report({ node, messageId: 'raw' });
      },
    };
  },
};
