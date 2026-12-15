/**
 * Feature files that still depend on a vendor adapter and wait for a migration
 * step. Each value is the reason and the exact vendor dependencies of that file:
 * `<module>#<name>` for a vendor module name and `id:<token>=<count>` for provider
 * id references. A step that moves a path removes its entry. Paths are relative to
 * `apps/mobile/src`.
 */
export type FeatureVendorEntry = readonly [
  reason: string,
  dependencies: string,
];

const contextWindow =
  'Small context window branch; moves to the shared context window capability.';
const visitPeriodTool =
  'Visit Questions period tool reuses the Apple schema instant pattern.';
const templateOpening =
  'Only the on-device native template proposal can own a contextual opening.';
const periodCoverage =
  'Health Summary period coverage reads local evidence only for the on-device model.';
const openingDiagnostic =
  'Opening diagnostics attribute Health Summary only to the platform model routes.';
const a2uiDiagnostic =
  'A2UI envelope diagnostic applies only to the ChatGPT plan transport.';
const selection =
  'Selection or account resolution; moves to the provider layer before the last step.';
const conversationPhoto =
  'Conversation photo path uses photo helpers from the OpenAI adapter package.';
const dailyHandoff =
  'Local Daily document binds the Apple native handoff fence inside the feature.';
const recap =
  'Recording recap swaps in a text-only Apple provider for the on-device route.';
const calendarDecisions =
  'Calendar Decisions builds its OpenAI provider inside the feature folder.';
const encounterPages =
  'Encounter review dispatches vendor page wires and native page bindings directly.';
const recording =
  'Recording and voice selection branch on Apple routes and native Apple classes.';

export const featureVendorPending: Readonly<
  Record<string, FeatureVendorEntry>
> = {
  'agent/visitQuestions/appleVisitPeriodTool.ts': [
    visitPeriodTool,
    'providers/apple/schema-helpers#visitInstantPattern',
  ],
  'agent/visitQuestions/workflow.ts': [
    contextWindow,
    '@orot/provider-apple#APPLE_PCC_PROVIDER_ID @orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PCC_PROVIDER_ID=2 id:APPLE_PROVIDER_ID=2',
  ],
  'aiFeatures/integration/conversationModelControlCopy.ts': [
    selection,
    '@orot/provider-apple#APPLE_PCC_PROVIDER_ID @orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PCC_PROVIDER_ID=2 id:APPLE_PROVIDER_ID=2',
  ],
  'aiFeatures/integration/conversationModelPhotoInput.ts': [
    conversationPhoto,
    '@orot/provider-openai#isBoundedInlineJPEG providers/directPhotoPort#directPhotoPort',
  ],
  'aiFeatures/integration/conversationNativeSelectionWitness.ts': [
    selection,
    '@orot/provider-apple#APPLE_PCC_PROVIDER_ID @orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PCC_PROVIDER_ID=2 id:APPLE_PROVIDER_ID=2 id:chatgpt-plan:=1',
  ],
  'aiFeatures/integration/conversationSelectionWitness.ts': [
    selection,
    'id:chatgpt-plan:=1',
  ],
  'aiFeatures/integration/conversationSummaryIntegration.ts': [
    templateOpening,
    '@orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PROVIDER_ID=3',
  ],
  'aiFeatures/integration/dailyDocumentOwner.ts': [
    dailyHandoff,
    '@orot/provider-apple#AppleGenerationOptions providers/apple/dailyRequestBinding#bindDailyAppleRequest providers/apple/nativeBridge#dailyAppleProtection',
  ],
  'aiFeatures/integration/featurePhotoInput.ts': [
    conversationPhoto,
    'providers/directPhotoPort#directPhotoPort',
  ],
  'aiFeatures/integration/healthPatternPresentationLoss.ts': [
    selection,
    'providers/selection/chatGPTServices#subscribeChatGPTAccountChanges',
  ],
  'aiFeatures/integration/healthSummaryDiagnostic.ts': [
    openingDiagnostic,
    '@orot/provider-apple#APPLE_PCC_PROVIDER_ID @orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PCC_PROVIDER_ID=2 id:APPLE_PROVIDER_ID=2 providers/selection/privateCloudCompute#APPLE_PCC_MODEL_ID',
  ],
  'aiFeatures/integration/healthSummaryOpeningPreflight.ts': [
    openingDiagnostic,
    '@orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PROVIDER_ID=2',
  ],
  'aiFeatures/integration/healthSummaryWithinPeriodCoverage.ts': [
    periodCoverage,
    '@orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PROVIDER_ID=2',
  ],
  'aiFeatures/integration/photoModelSend.ts': [
    conversationPhoto,
    '@orot/provider-openai#captureDirectPhotoGroup',
  ],
  'aiFeatures/integration/privateHealthSummaryTools.ts': [
    contextWindow,
    '@orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PROVIDER_ID=2',
  ],
  'aiFeatures/integration/provider.ts': [
    selection,
    'id:APPLE_PCC_PROVIDER_ID=3 providers/selection/chatGPTServices#ChatGPTSelectionServices providers/selection/chatGPTServices#nativeChatGPTSelectionServices providers/selection/privateCloudCompute#APPLE_PCC_DISPLAY_NAME providers/selection/privateCloudCompute#APPLE_PCC_MODEL_ID providers/selection/privateCloudCompute#APPLE_PCC_PROVIDER_ID providers/selection/privateCloudCompute#loadPrivateCloudComputeOption',
  ],
  'aiFeatures/integration/savedChatGPTModelLabel.ts': [
    selection,
    'id:chatgpt-plan:=1',
  ],
  'aiFeatures/integration/selectedAiProviderResolution.ts': [
    selection,
    'id:APPLE_PCC_PROVIDER_ID=2 providers/selection/privateCloudCompute#APPLE_PCC_PROVIDER_ID',
  ],
  'aiFeatures/integration/selectedRecordingConversation.ts': [
    recording,
    '@orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PROVIDER_ID=2',
  ],
  'aiFeatures/integration/selectedRecordingProvider.ts': [
    recording,
    '@orot/provider-apple#APPLE_PCC_PROVIDER_ID @orot/provider-apple#APPLE_PROVIDER_ID @orot/provider-apple#AppleFoundationModelsProvider id:APPLE_PCC_PROVIDER_ID=2 id:APPLE_PROVIDER_ID=2',
  ],
  'aiFeatures/integration/sendConversationPhotoImage.ts': [
    conversationPhoto,
    '@orot/provider-openai#captureDirectPhotoGroup providers/directPhotoPort#directPhotoPort',
  ],
  'aiFeatures/integration/summaryHealthPromptWitness.ts': [
    contextWindow,
    '@orot/provider-apple#APPLE_PCC_PROVIDER_ID @orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PCC_PROVIDER_ID=2 id:APPLE_PROVIDER_ID=2',
  ],
  'aiFeatures/integration/warmNativeChatGPTSelection.ts': [
    selection,
    'providers/selection/chatGPTServices#nativeChatGPTSelectionServices',
  ],
  'calendarModelSettings/calendarCatalogCache.ts': [
    calendarDecisions,
    '@orot/provider-openai#calendarDecisionsModel id:openai-api-decisions=1',
  ],
  'calendarModelSettings/decisionsProvider.ts': [
    calendarDecisions,
    '@orot/provider-openai#calendarDecisionsModel @orot/provider-openai#classifyCalendarDecisions id:openai-api-decisions=1',
  ],
  'calendarModelSettings/decisionsRequest.ts': [
    calendarDecisions,
    '@orot/provider-openai#CalendarDecisionCandidate @orot/provider-openai#calendarDecisionValues @orot/provider-openai#validateCalendarDecisionCandidates',
  ],
  'calendarModelSettings/readCalendarCatalogDisplay.ts': [
    calendarDecisions,
    '@orot/provider-openai#calendarDecisionsModel',
  ],
  'calendarModelSettings/resolveCalendarModel.ts': [
    calendarDecisions,
    'id:openai-api-decisions=1',
  ],
  'calendarModelSettings/useCalendarModelConfirmation.ts': [
    calendarDecisions,
    'id:openai-api-decisions=1',
  ],
  'diseaseHypotheses/partitionedSymptomSummaryTask.ts': [
    contextWindow,
    '@orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PROVIDER_ID=2',
  ],
  'encounterReview/chatGPTPlanPageDispatch.ts': [
    encounterPages,
    '@orot/provider-openai#ProtectedEncounterPageWire @orot/provider-openai#protectedEncounterPageWire',
  ],
  'encounterReview/localEncounterPageExtraction.ts': [
    encounterPages,
    '@orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PROVIDER_ID=3 providers/apple/encounterPageBinding#bindAppleEncounterPage',
  ],
  'encounterReview/longEncounterReview.ts': [
    encounterPages,
    '@orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PROVIDER_ID=2',
  ],
  'encounterReview/remoteLongEncounterAdmission.ts': [
    encounterPages,
    '@orot/provider-apple#APPLE_PCC_PROVIDER_ID id:APPLE_PCC_PROVIDER_ID=2',
  ],
  'ragConversation/conversationA2UIFinalDiagnostic.ts': [
    a2uiDiagnostic,
    'id:chatgpt-plan:=1',
  ],
  'ragConversation/conversationDirectPhotoPorts.ts': [
    conversationPhoto,
    '@orot/provider-openai#captureDirectPhotoGroup',
  ],
  'ragConversation/conversationStoredPhotos.ts': [
    conversationPhoto,
    '@orot/provider-openai#captureDirectPhotoGroup',
  ],
  'ragConversation/conversationWorkflowOutcome.ts': [
    contextWindow,
    '@orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PROVIDER_ID=2',
  ],
  'ragConversation/performDirectPhotoSend.ts': [
    conversationPhoto,
    'providers/directPhotoPort#directPhotoPort',
  ],
  'ragConversation/pickDirectPhotoGroup.ts': [
    conversationPhoto,
    '@orot/provider-openai#captureDirectPhotoGroup',
  ],
  'routes/SettingsProviderRoute.tsx': [
    selection,
    'providers/selection/chatGPTServices#subscribeChatGPTAccountChanges',
  ],
  'routes/SettingsRouteAccountSummaries.ts': [
    selection,
    'providers/openai#OpenAIAccountSummary providers/selection/chatGPTServices#nativeChatGPTSelectionServices',
  ],
  'transcription/recapCompletion.ts': [
    recap,
    '@orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PROVIDER_ID=3 providers/apple#appleRecapProvider',
  ],
  'voiceSettings/VoiceSettingsUnavailablePccOption.tsx': [
    recording,
    'providers/apple#applePrivateCloudComputeProvider providers/selection/privateCloudCompute#APPLE_PCC_MODEL_ID',
  ],
};
