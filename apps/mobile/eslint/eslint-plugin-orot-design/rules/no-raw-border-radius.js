'use strict';

const { createRawNumberRule } = require('../lib/rawNumber');

const RADIUS = /^border(?:(?:Top|Bottom)(?:Left|Right|Start|End))?Radius$/;

module.exports = createRawNumberRule({
  description: 'Require appRadii tokens instead of raw border radius numbers',
  isKey: key => typeof key === 'string' && RADIUS.test(key),
  allowZero: true,
  message:
    "원시 모서리 반경('{{prop}}: {{value}}')을 직접 사용할 수 없습니다. apps/mobile/src/layout/appRadii.ts의 appRadii 토큰(예: appRadii.md, appRadii.lg, appRadii.xl, 원형/알약형은 appRadii.full 또는 diameter / 2)을 사용하세요.",
});
