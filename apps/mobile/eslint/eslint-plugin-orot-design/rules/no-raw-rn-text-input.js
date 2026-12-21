'use strict';

const { moduleMemberVisitors } = require('../lib/ast');

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require PillTextInput or PillTextInputShell instead of raw React Native TextInput',
    },
    schema: [],
    messages: {
      raw: 'react-native의 원시 TextInput을 직접 import하지 마세요. 앱 전역의 편집 필드는 apps/mobile/src/layout/PillTextInput.tsx의 PillTextInput, PillTextInputShell, PillTextEditingInput을 재사용하세요.',
    },
  },
  create(context) {
    return moduleMemberVisitors('react-native', new Set(['TextInput']), node =>
      context.report({ node, messageId: 'raw' }),
    );
  },
};
