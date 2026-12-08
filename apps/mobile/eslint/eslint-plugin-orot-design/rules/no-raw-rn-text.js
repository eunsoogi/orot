'use strict';

const { moduleMemberVisitors } = require('../lib/ast');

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
    return moduleMemberVisitors('react-native', new Set(['Text']), node =>
      context.report({ node, messageId: 'raw' }),
    );
  },
};
