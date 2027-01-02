module.exports = {
  root: true,
  extends: '@react-native',
  plugins: ['orot-design'],
  reportUnusedDisableDirectives: true,
  rules: {
    // Top level, not in the app override: ESLint resolves --config override globs from the cwd,
    // so a direct run from the repo root would otherwise keep the preset's warning.
    'eslint-comments/no-unlimited-disable': 'error',
  },
  overrides: [
    {
      // The official TypeScript extension distinguishes overload declarations from real duplicates.
      files: ['*.ts', '*.tsx'],
      rules: {
        'no-dupe-class-members': 'off',
        '@typescript-eslint/no-dupe-class-members': 'error',
      },
    },
    {
      // Root lint also checks packages/* with this config, so design rules stay app-scoped.
      // App-wide fixtures are outside src. Feature fixtures live in testSupport.
      files: ['src/**/*.{ts,tsx}', 'App.tsx'],
      excludedFiles: [
        'src/**/__tests__/**',
        'src/**/testSupport/**',
        'src/**/*.test.{ts,tsx}',
        'src/**/*.spec.{ts,tsx}',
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
        'orot-design/no-raw-date-formatting': [
          'error',
          { allow: ['src/i18n/'] },
        ],
      },
    },
    {
      // The palette source of truth defines the raw values every other file must reference.
      files: ['src/layout/appColors.ts'],
      rules: {
        'orot-design/no-raw-color-literals': 'off',
        'orot-design/no-direct-app-color-palettes': 'off',
      },
    },
    {
      // The shared scales define the raw values every other file must reference.
      files: [
        'src/layout/appTypography.ts',
        'src/layout/appRadii.ts',
        'src/layout/appSpacing.ts',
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
        'src/layout/AppText.tsx',
        'src/layout/AiResponseText.tsx',
        'src/layout/AppButton.tsx',
        'src/layout/AppButtonListContent.tsx',
      ],
      rules: { 'orot-design/no-raw-rn-text': 'off' },
    },
    {
      // Shared pill input owns the raw TextInput; focus helpers only inspect TextInput.State.
      files: [
        'src/layout/PillTextInput.tsx',
        'src/navigation/useDockedKeyboardPadding.ts',
        'src/ragConversation/conversationComposerFocusReturn.ts',
      ],
      rules: { 'orot-design/no-raw-rn-text-input': 'off' },
    },
    {
      // Legacy: NextVisitQuestionsTheme injects its own string colors (DESIGN.md).
      // Remove when that theme is promoted to the shared API and these files adopt AppText.
      files: [
        'src/nextVisitQuestions/EvidenceCaveats.tsx',
        'src/nextVisitQuestions/InlineVisitQuestionCard.tsx',
        'src/nextVisitQuestions/NextVisitComponents.tsx',
        'src/nextVisitQuestions/NextVisitGenerationSection.tsx',
        'src/nextVisitQuestions/NextVisitQuestionsScreenView.tsx',
        'src/nextVisitQuestions/QuestionCard.tsx',
        'src/nextVisitQuestions/QuestionCardActionButton.tsx',
        'src/nextVisitQuestions/QuestionPriorityControl.tsx',
        'src/nextVisitQuestions/QuestionReviewSection.tsx',
        'src/nextVisitQuestions/SavedQuestionsSection.tsx',
        'src/nextVisitQuestions/SourceEvidenceSheet.tsx',
        'src/nextVisitQuestions/VisitContextCards.tsx',
      ],
      rules: { 'orot-design/no-raw-rn-text': 'off' },
    },
    {
      // Legacy: a light-only stylesheet awaiting its dark-appearance migration.
      files: ['src/agent/visitQuestions/VisitQuestionReview.styles.ts'],
      rules: { 'orot-design/no-raw-color-literals': 'off' },
    },
  ],
};
