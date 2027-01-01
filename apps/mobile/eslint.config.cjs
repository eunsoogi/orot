const reactNative = require('@react-native/eslint-config/flat');
const orotDesign = require('eslint-plugin-orot-design');
const reactVersion = require('react/package.json').version;

module.exports = [
  ...reactNative,
  {
    // Preserve the existing mobile Babel config when lint runs from the repository root.
    files: ['**/*.{js,jsx}'],
    languageOptions: { parserOptions: { babelOptions: { cwd: __dirname } } },
  },
  {
    files: [
      'apps/mobile/**/*.{js,jsx,mjs,cjs,ts,tsx}',
      'packages/**/*.{js,jsx,mjs,cjs,ts,tsx}',
    ],
    plugins: { 'orot-design': orotDesign },
    // Match the mobile runtime when package-only lint starts from the workspace root.
    settings: { react: { version: reactVersion } },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      // This rule applies to the entire workspace lint inventory.
      'eslint-comments/no-unlimited-disable': 'error',
    },
  },
  {
    // Root lint also checks packages/* with this config, so design rules stay app-scoped.
    // App-wide fixtures are outside src. Feature fixtures live in testSupport.
    files: ['apps/mobile/src/**/*.{ts,tsx}', 'apps/mobile/App.tsx'],
    ignores: [
      'apps/mobile/src/**/__tests__/**',
      'apps/mobile/src/**/testSupport/**',
      'apps/mobile/src/**/*.test.{ts,tsx}',
      'apps/mobile/src/**/*.spec.{ts,tsx}',
    ],
    rules: {
      'eslint-comments/require-description': [
        'error',
        { ignore: ['eslint-enable'] },
      ],
      'orot-design/no-raw-color-literals': 'error',
      'orot-design/no-low-contrast-text-color': 'error',
      'orot-design/no-raw-rn-text': 'error',
      'orot-design/no-raw-rn-text-input': 'error',
      'orot-design/no-dynamic-type-clamping': 'error',
      'orot-design/no-raw-rn-button': 'error',
      'orot-design/require-pressable-accessibility-role': 'error',
      'orot-design/no-direct-app-color-palettes': 'error',
      'orot-design/no-raw-font-size': 'error',
      'orot-design/no-raw-border-radius': 'error',
      'orot-design/no-raw-spacing': 'error',
      // Shared-module rules (docs/code-reuse.md). Each allow list names only the owner itself.
      'orot-design/no-direct-native-modules': [
        'error',
        {
          allow: [
            'src/native/requireNativeModule.ts',
            'src/providers/diagnostics.ts',
          ],
        },
      ],
      'orot-design/no-direct-provider-diagnostics': [
        'error',
        { allow: ['src/providers/diagnostics.ts'] },
      ],
      'orot-design/no-direct-app-state-listener': [
        'error',
        { allow: ['src/appEntry/appForeground.ts'] },
      ],
      'orot-design/no-raw-confirm-alert': [
        'error',
        { allow: ['src/ui/confirmDialog.ts'] },
      ],
      'orot-design/no-raw-date-formatting': ['error', { allow: ['src/i18n/'] }],
    },
  },
  {
    // The palette source of truth defines the raw values every other file must reference.
    files: ['apps/mobile/src/layout/appColors.ts'],
    rules: {
      'orot-design/no-raw-color-literals': 'off',
      'orot-design/no-direct-app-color-palettes': 'off',
    },
  },
  {
    // The shared scales define the raw values every other file must reference.
    files: [
      'apps/mobile/src/layout/appTypography.ts',
      'apps/mobile/src/layout/appRadii.ts',
      'apps/mobile/src/layout/appSpacing.ts',
    ],
    rules: {
      'orot-design/no-raw-font-size': 'off',
      'orot-design/no-raw-border-radius': 'off',
      'orot-design/no-raw-spacing': 'off',
    },
  },
  {
    // Shared text and button primitives wrap the raw Text that callers must not use.
    files: [
      'apps/mobile/src/layout/AppText.tsx',
      'apps/mobile/src/layout/AiResponseText.tsx',
      'apps/mobile/src/layout/AppButton.tsx',
      'apps/mobile/src/layout/AppButtonListContent.tsx',
    ],
    rules: { 'orot-design/no-raw-rn-text': 'off' },
  },
  {
    // Shared pill input owns the raw TextInput; focus helpers only inspect TextInput.State.
    files: [
      'apps/mobile/src/layout/PillTextInput.tsx',
      'apps/mobile/src/navigation/useDockedKeyboardPadding.ts',
      'apps/mobile/src/ragConversation/conversationComposerFocusReturn.ts',
    ],
    rules: { 'orot-design/no-raw-rn-text-input': 'off' },
  },
  {
    // Legacy: NextVisitQuestionsTheme injects its own string colors (DESIGN.md).
    // Remove when that theme is promoted to the shared API and these files adopt AppText.
    files: [
      'apps/mobile/src/nextVisitQuestions/EvidenceCaveats.tsx',
      'apps/mobile/src/nextVisitQuestions/InlineVisitQuestionCard.tsx',
      'apps/mobile/src/nextVisitQuestions/NextVisitComponents.tsx',
      'apps/mobile/src/nextVisitQuestions/NextVisitGenerationSection.tsx',
      'apps/mobile/src/nextVisitQuestions/NextVisitQuestionsScreenView.tsx',
      'apps/mobile/src/nextVisitQuestions/QuestionCard.tsx',
      'apps/mobile/src/nextVisitQuestions/QuestionCardActionButton.tsx',
      'apps/mobile/src/nextVisitQuestions/QuestionPriorityControl.tsx',
      'apps/mobile/src/nextVisitQuestions/QuestionReviewSection.tsx',
      'apps/mobile/src/nextVisitQuestions/SavedQuestionsSection.tsx',
      'apps/mobile/src/nextVisitQuestions/SourceEvidenceSheet.tsx',
      'apps/mobile/src/nextVisitQuestions/VisitContextCards.tsx',
    ],
    rules: { 'orot-design/no-raw-rn-text': 'off' },
  },
  {
    // Legacy: a light-only stylesheet awaiting its dark-appearance migration.
    files: [
      'apps/mobile/src/agent/visitQuestions/VisitQuestionReview.styles.ts',
    ],
    rules: { 'orot-design/no-raw-color-literals': 'off' },
  },
];
