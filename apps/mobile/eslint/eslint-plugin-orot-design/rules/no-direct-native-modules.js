'use strict';

const { keyName } = require('../lib/ast');
const {
  accessVisitors,
  allowSchema,
  isAllowedFile,
} = require('../lib/moduleAccess');

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Read native modules through the shared lookup only',
    },
    schema: allowSchema,
    messages: {
      direct:
        'NativeModules를 직접 읽지 마세요. 모듈을 소유한 래퍼 파일에서 apps/mobile/src/native/requireNativeModule.ts의 optionalNativeModule 또는 requireNativeModule을 사용하세요.',
    },
  },
  create(context) {
    if (isAllowedFile(context)) return {};
    const report = node => context.report({ node, messageId: 'direct' });
    const reportSpecifiers = (node, name) => {
      if (!node.source || node.source.value !== 'react-native') return;
      if (node.importKind === 'type' || node.exportKind === 'type') return;
      for (const specifier of node.specifiers) {
        if (specifier.importKind === 'type' || specifier.exportKind === 'type')
          continue;
        if (keyName(specifier[name]) === 'NativeModules') report(specifier);
      }
    };
    // Holding the registry is enough to read any module, so the import itself is reported.
    return {
      ...accessVisitors(context, ['react-native', 'NativeModules'], report),
      ImportDeclaration: node => reportSpecifiers(node, 'imported'),
      ExportNamedDeclaration: node => reportSpecifiers(node, 'local'),
    };
  },
};
