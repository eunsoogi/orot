'use strict';

const {
  accessPath,
  accessVisitors,
  allowSchema,
  isAllowedFile,
  resolvedString,
} = require('../lib/moduleAccess');

const MODULE = 'OrotProviderDiagnostics';
const LOOKUPS = new Set(['optionalNativeModule', 'requireNativeModule']);

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Keep one owner for the provider diagnostics native module',
    },
    schema: allowSchema,
    messages: {
      direct:
        'OrotProviderDiagnostics는 apps/mobile/src/providers/diagnostics.ts에서만 읽습니다. 그 파일의 providerDiagnostic 또는 readProviderDiagnosticsBridge를 사용하세요.',
    },
  },
  create(context) {
    if (isAllowedFile(context)) return {};
    const report = node => context.report({ node, messageId: 'direct' });
    return {
      ...accessVisitors(
        context,
        ['react-native', 'NativeModules', MODULE],
        report,
      ),
      // The shared lookup must not become a second way to reach the same module.
      CallExpression(node) {
        const scope = context.sourceCode.getScope(node);
        const path = accessPath(node.callee, scope);
        if (
          path &&
          LOOKUPS.has(path[path.length - 1]) &&
          resolvedString(node.arguments[0], scope) === MODULE
        )
          report(node);
      },
    };
  },
};
