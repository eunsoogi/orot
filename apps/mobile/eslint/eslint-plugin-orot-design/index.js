'use strict';

/** Local Orot design system rules; apps/mobile/.eslintrc.js scopes them to app source. */
module.exports = {
  rules: {
    'no-dynamic-type-clamping': require('./rules/no-dynamic-type-clamping'),
    'no-low-contrast-text-color': require('./rules/no-low-contrast-text-color'),
    'no-raw-color-literals': require('./rules/no-raw-color-literals'),
    'no-raw-rn-button': require('./rules/no-raw-rn-button'),
    'no-raw-rn-text': require('./rules/no-raw-rn-text'),
    'require-pressable-accessibility-role': require('./rules/require-pressable-accessibility-role'),
  },
};
