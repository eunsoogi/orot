'use strict';

const {
  accessVisitors,
  allowSchema,
  isAllowedFile,
} = require('../lib/moduleAccess');

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Subscribe to AppState through the shared app-active module',
    },
    schema: allowSchema,
    messages: {
      direct:
        'AppState.addEventListener를 직접 호출하지 마세요. apps/mobile/src/appEntry/appForeground.ts의 useAppForeground, useAppForegroundTransitions, subscribeToAppStateChanges 또는 subscribeToMemoryWarnings를 사용하세요.',
    },
  },
  create(context) {
    if (isAllowedFile(context)) return {};
    return accessVisitors(
      context,
      ['react-native', 'AppState', 'addEventListener'],
      node => context.report({ node, messageId: 'direct' }),
    );
  },
};
