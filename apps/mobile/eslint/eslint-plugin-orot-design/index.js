'use strict';

/** Local Orot design system rules; apps/mobile/.eslintrc.js scopes them to app source. */
module.exports = {
  rules: {
    'no-direct-app-color-palettes': require('./rules/no-direct-app-color-palettes'),
    'no-dynamic-type-clamping': require('./rules/no-dynamic-type-clamping'),
    'no-low-contrast-text-color': require('./rules/no-low-contrast-text-color'),
    'no-raw-border-radius': require('./rules/no-raw-border-radius'),
    'no-raw-color-literals': require('./rules/no-raw-color-literals'),
    'no-raw-font-size': require('./rules/no-raw-font-size'),
    'no-raw-rn-button': require('./rules/no-raw-rn-button'),
    'no-raw-rn-text': require('./rules/no-raw-rn-text'),
    'no-raw-rn-text-input': require('./rules/no-raw-rn-text-input'),
    'no-raw-spacing': require('./rules/no-raw-spacing'),
    'require-pressable-accessibility-role': require('./rules/require-pressable-accessibility-role'),
  },
};
