'use strict';

const { createRawNumberRule } = require('../lib/rawNumber');

const SPACING =
  /^(?:padding|margin)(?:Top|Bottom|Left|Right|Start|End|Horizontal|Vertical)?$|^(?:gap|rowGap|columnGap)$/;

module.exports = createRawNumberRule({
  description:
    'Require appSpacing tokens instead of raw padding, margin and gap numbers',
  isKey: key => typeof key === 'string' && SPACING.test(key),
  allowZero: true,
  message:
    "원시 간격 숫자('{{prop}}: {{value}}')를 직접 사용할 수 없습니다. apps/mobile/src/layout/appSpacing.ts의 appSpacing(예: appSpacing.sm, appSpacing.md, appSpacing.lg, appSpacing.xl) 또는 hubSpacing 토큰을 사용하세요.",
});
