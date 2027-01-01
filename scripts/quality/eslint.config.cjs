const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node,
    },
    // Preserve checks that ESLint 9 removed from its recommended set or weakened by default.
    rules: {
      'no-extra-semi': 'error',
      'no-inner-declarations': ['error', 'functions', { blockScopedFunctions: 'disallow' }],
      'no-mixed-spaces-and-tabs': 'error',
      'no-new-native-nonconstructor': 'error',
      'no-constant-condition': ['error', { checkLoops: 'all' }],
    },
  },
  {
    // Jest's summary reader must recognize the ANSI escape byte to strip terminal color codes.
    files: ['scripts/ci/require-jest-summary.mjs'],
    rules: { 'no-control-regex': 'off' },
  },
];
