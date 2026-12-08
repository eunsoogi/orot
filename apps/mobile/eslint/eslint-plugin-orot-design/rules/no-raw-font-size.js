'use strict';

const { createRawNumberRule } = require('../lib/rawNumber');

const KEYS = new Set(['fontSize', 'lineHeight']);

module.exports = createRawNumberRule({
  description:
    'Require appTypography tokens instead of raw fontSize and lineHeight numbers',
  isKey: key => KEYS.has(key),
  allowZero: false,
  jsxProps: KEYS,
  message:
    "원시 타이포 숫자('{{prop}}: {{value}}')를 직접 사용할 수 없습니다. apps/mobile/src/layout/appTypography.ts의 appTypography 프리셋(예: appTypography.body, appTypography.subhead) 또는 appFontSizes·appLineHeights 토큰을 사용하세요.",
});
