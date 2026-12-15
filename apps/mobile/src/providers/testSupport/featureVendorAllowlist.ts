/**
 * Feature files that still import a vendor adapter or compare a vendor provider id.
 * `policy` entries are documented exceptions that stay: they name a planning-owned
 * allowlist or consent recipient. `pending` entries are dispatch, selection or
 * presentation paths that later migration steps move behind adapters; each step
 * removes its entries. Paths are relative to `apps/mobile/src`.
 */
type Entry = { readonly kind: 'policy' | 'pending'; readonly reason: string };

const policy = (reason: string): Entry => ({ kind: 'policy', reason });
const pending = (reason: string): Entry => ({ kind: 'pending', reason });

const contextWindow = pending(
  'Small context window branch; moves to the shared context window capability.',
);
const consentDisclosure = pending(
  'Consent disclosure names the recipient per provider; proposed consent policy exception.',
);
const selection = pending(
  'Saved provider selection or account resolution for platform and ChatGPT plan identities.',
);
const conversationPhoto = pending(
  'Conversation photo path uses the photo helpers that live in the OpenAI adapter package.',
);
const calendarDecisions = pending(
  'Calendar Decisions builds its OpenAI provider inside the feature folder.',
);
const encounterPages = pending(
  'Encounter review dispatches vendor page wires and native page bindings directly.',
);
const recording = pending(
  'Recording and voice selection branch on Apple routes and native Apple classes.',
);

export const featureVendorAllowlist: Readonly<Record<string, Entry>> = {
  'agent/execution/appDataModelAllowlist.ts': policy(
    'Planning-owned allowlist of providers that may write or read app data on the device.',
  ),
  'agent/execution/settingsConsentRecipient.ts': policy(
    'Consent names the exact recipient of each existing provider; wording and scope stay fixed.',
  ),
  'agent/execution/settingsConsentCredential.ts': policy(
    'Consent binds each existing provider to its own account credential owner.',
  ),
  'agent/execution/InferenceDisclosureModalPanel.tsx': consentDisclosure,
  'agent/execution/directPhotoConsentScope.ts': consentDisclosure,
  'agent/execution/prepareJointCalendarReview.ts': consentDisclosure,
  'agent/execution/settingsConsentCatalog.ts': consentDisclosure,
  'agent/execution/useModelSettingsReview.ts': consentDisclosure,
  'agent/visitQuestions/workflow.ts': contextWindow,
  'aiFeatures/integration/localOnlyHealthSummaryTask.ts': contextWindow,
  'aiFeatures/integration/summaryHealthPromptWitness.ts': contextWindow,
  'diseaseHypotheses/partitionedSymptomSummaryTask.ts': contextWindow,
  'ragConversation/conversationWorkflowOutcome.ts': contextWindow,
  'aiFeatures/integration/conversationSummaryIntegration.ts': pending(
    'Only the on-device native template proposal can own a contextual opening.',
  ),
  'aiFeatures/integration/healthSummaryWithinPeriodCoverage.ts': pending(
    'Health Summary period coverage reads local evidence only for the on-device model.',
  ),
  'aiFeatures/integration/healthSummaryDiagnostic.ts': pending(
    'Opening diagnostics attribute Health Summary only to the platform model routes.',
  ),
  'aiFeatures/integration/healthSummaryOpeningPreflight.ts': pending(
    'Opening preflight diagnostics observe only the on-device platform route.',
  ),
  'ragConversation/conversationA2UIFinalDiagnostic.ts': pending(
    'A2UI envelope diagnostic applies only to the ChatGPT plan transport.',
  ),
  'aiFeatures/integration/provider.ts': selection,
  'aiFeatures/integration/selectedAiProviderResolution.ts': selection,
  'aiFeatures/integration/conversationModelControlCopy.ts': selection,
  'aiFeatures/integration/conversationNativeSelectionWitness.ts': selection,
  'aiFeatures/integration/conversationSelectionWitness.ts': selection,
  'aiFeatures/integration/savedChatGPTModelLabel.ts': selection,
  'aiFeatures/integration/warmNativeChatGPTSelection.ts': selection,
  'routes/SettingsProviderRoute.tsx': selection,
  'routes/SettingsRouteAccountSummaries.ts': selection,
  'aiFeatures/integration/conversationModelPhotoInput.ts': conversationPhoto,
  'aiFeatures/integration/featurePhotoInput.ts': conversationPhoto,
  'aiFeatures/integration/photoModelSend.ts': conversationPhoto,
  'aiFeatures/integration/sendConversationPhotoImage.ts': conversationPhoto,
  'ragConversation/conversationDirectPhotoPorts.ts': conversationPhoto,
  'ragConversation/conversationStoredPhotos.ts': conversationPhoto,
  'ragConversation/performDirectPhotoSend.ts': conversationPhoto,
  'ragConversation/pickDirectPhotoGroup.ts': conversationPhoto,
  'aiFeatures/integration/dailyDocumentOwner.ts': pending(
    'Local Daily document binds the Apple native handoff fence inside the feature.',
  ),
  'transcription/recapCompletion.ts': pending(
    'Recording recap swaps in a text-only Apple provider for the on-device route.',
  ),
  'calendarModelSettings/calendarCatalogCache.ts': calendarDecisions,
  'calendarModelSettings/decisionsProvider.ts': calendarDecisions,
  'calendarModelSettings/decisionsRequest.ts': calendarDecisions,
  'calendarModelSettings/readCalendarCatalogDisplay.ts': calendarDecisions,
  'calendarModelSettings/resolveCalendarModel.ts': calendarDecisions,
  'calendarModelSettings/useCalendarModelConfirmation.ts': calendarDecisions,
  'encounterReview/chatGPTPlanPageDispatch.ts': encounterPages,
  'encounterReview/localEncounterPageExtraction.ts': encounterPages,
  'encounterReview/longEncounterReview.ts': encounterPages,
  'encounterReview/remoteLongEncounterAdmission.ts': encounterPages,
  'aiFeatures/integration/selectedRecordingConversation.ts': recording,
  'aiFeatures/integration/selectedRecordingProvider.ts': recording,
  'voiceSettings/VoiceSettingsUnavailablePccOption.tsx': recording,
};
