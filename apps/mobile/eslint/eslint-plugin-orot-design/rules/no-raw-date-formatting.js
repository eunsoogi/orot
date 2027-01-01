'use strict';

const { keyName, staticString, unwrap } = require('../lib/ast');
const {
  hasDateOptions,
  isAssembledDateKey,
  isProvenDate,
} = require('../lib/dateExpressions');
const {
  accessVisitors,
  allowSchema,
  isAllowedFile,
} = require('../lib/moduleAccess');

// Only Date has these two; toLocaleString also exists on numbers and needs proof.
const DATE_ONLY_METHODS = new Set(['toLocaleDateString', 'toLocaleTimeString']);

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Format dates and build date keys in the shared modules only',
    },
    schema: allowSchema,
    messages: {
      format:
        '날짜·시각 포맷을 직접 만들지 마세요. 화면 표기는 apps/mobile/src/i18n의 formatDate, formatTime, formatDateTime 또는 i18n/dateDisplay.ts를, 시간대 확인과 날짜 계산은 i18n/civilTime.ts의 deviceTimeZone과 civilTimeFormatter를 사용하세요.',
      key: 'YYYY-MM-DD 날짜 키를 직접 조립하지 마세요. @orot/domain(packages/domain/src/localDate.ts)의 deviceLocalDateKey, dateKeyAtStoredOffset, normalizedCalendarDateKey 가운데 기준이 맞는 함수를 사용하세요.',
    },
  },
  create(context) {
    const visitorKeys = context.sourceCode.visitorKeys;
    const checkKey = node => {
      if (
        isAssembledDateKey(node, context.sourceCode.getScope(node), visitorKeys)
      )
        context.report({ node, messageId: 'key' });
    };
    // The allow list covers formatting only. The date key owner is a package outside this rule.
    const allowed = isAllowedFile(context);
    const reportFormat = node => {
      if (!allowed) context.report({ node, messageId: 'format' });
    };
    const intl = accessVisitors(
      context,
      ['Intl', 'DateTimeFormat'],
      reportFormat,
    );
    return {
      ...intl,
      MemberExpression(node) {
        intl.MemberExpression(node);
        const name = node.computed
          ? staticString(node.property)
          : keyName(node.property);
        if (DATE_ONLY_METHODS.has(name)) reportFormat(node);
        if (name !== 'toLocaleString') return;
        const scope = context.sourceCode.getScope(node);
        const call = node.parent;
        const options =
          call.type === 'CallExpression' && call.callee === node
            ? call.arguments[1]
            : undefined;
        if (isProvenDate(node.object, scope) || hasDateOptions(options, scope))
          reportFormat(node);
      },
      TemplateLiteral: checkKey,
      BinaryExpression(node) {
        // Check a whole `a + b + c` chain once, from its outermost node.
        const parent = node.parent;
        const nested =
          parent.type === 'BinaryExpression' && parent.operator === '+';
        if (node.operator === '+' && !nested) checkKey(node);
      },
      CallExpression(node) {
        const callee = unwrap(node.callee);
        if (
          callee.type === 'MemberExpression' &&
          keyName(callee.property) === 'join' &&
          staticString(node.arguments[0]) === '-'
        )
          checkKey(node);
      },
    };
  },
};
