// Each Questions leaf owns complete methods and one 20-minute preparation, execution and cleanup budget.
const questionFixture = { profiles: ['fixtures'], suites: ['questions'], minutes: 20 };

export const questionCohorts = {
  questions: questionFixture,
  'questions-review': {
    ...questionFixture,
    classes: ['NextVisitReviewUITests', 'VisitQuestionConsentUITests'],
  },
  'questions-conversation': {
    ...questionFixture,
    // Keep native conversation journeys together with their own preparation and artifact budget.
    cases: [
      'AssistantAppearanceUITests/testRequiredAppearanceNameKeyboardAndRelaunch',
      'AssistantReplyEntryUITests/testSavedReplyWaitsForAppearanceAndOpensAfterSave',
      'ReplyFocusGeometryUITests/testSavedReplyAndNewerGenerationRevealWithinRealViewport',
      'ConversationComposerDockUITests/testDockRemainsReachableAcrossConversationStates',
      'ConversationToolEventsUITests/testSyntheticToolCallsExpandIndependentlyWithNativeTargets',
      'ConversationContinuousEntryUITests/testContinuousEntryRestoresChoiceBoundaryAfterRestart',
      'ConversationRetentionUITests/testCompletionCommitsWhileBackgroundLeaseIsActive',
      'ConversationRetentionUITests/testNativeLeaseEndsAfterCommittedCompletion',
      'ConversationRetentionUITests/testNativeLeaseEndsAfterProviderFailure',
      'ConversationRetentionUITests/testNativeLeaseEndsAfterExplicitStop',
    ],
  },
  'questions-accessibility': {
    ...questionFixture,
    // These standalone methods retain keyboard, large-text, gesture and cleanup boundaries.
    cases: [
      'KeyboardSafeAreaUITests/testKoreanPrimaryActionRemainsReachableWithLargeTextAndKeyboardOpen',
      'ConversationComposerDockUITests/testFailureKeepsComposerReachable',
      'ConversationComposerDockUITests/testCompactContinuousConversationRetainsEarlierTurns',
      'ConversationComposerDockUITests/testNoticeStaysReadableOverScrolledMessages',
      'ConversationA2UIAccessibilityUITests/testCompletedReplyAccessibilityLayoutScalesWithDynamicType',
      'ConversationA2UIAccessibilityUITests/testVoiceOverReadsCompletedReplyInOrder',
      'ConversationVisitPreparationUITests/testLongPreparedQuestionKeepsAccessibleOrderWithLargeTextAndKeyboard',
    ],
  },
  'questions-literature': {
    ...questionFixture,
    // Complete persistence/appearance journeys need independent whole-job preparation and cleanup budgets.
    cases: [
      'SummaryAndLiteratureUITests/testLiteratureConsentSearchRecoveryAndCancelledReadAcrossAppearances',
    ],
  },
};
