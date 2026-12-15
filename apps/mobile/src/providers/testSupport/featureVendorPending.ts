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

const selection =
  'Selection or account resolution; moves to the provider layer before the last step.';

export const featureVendorPending: Readonly<
  Record<string, FeatureVendorEntry>
> = {
  'aiFeatures/integration/conversationModelControlCopy.ts': [
    selection,
    '@orot/provider-apple#APPLE_PCC_PROVIDER_ID @orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PCC_PROVIDER_ID=2 id:APPLE_PROVIDER_ID=2',
  ],
  'aiFeatures/integration/conversationNativeSelectionWitness.ts': [
    selection,
    '@orot/provider-apple#APPLE_PCC_PROVIDER_ID @orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PCC_PROVIDER_ID=2 id:APPLE_PROVIDER_ID=2 id:chatgpt-plan:=1',
  ],
  'aiFeatures/integration/conversationSelectionWitness.ts': [
    selection,
    'id:chatgpt-plan:=1',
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
  'aiFeatures/integration/warmNativeChatGPTSelection.ts': [
    selection,
    'providers/selection/chatGPTServices#nativeChatGPTSelectionServices',
  ],
  'routes/SettingsProviderRoute.tsx': [
    selection,
    'providers/selection/chatGPTServices#subscribeChatGPTAccountChanges',
  ],
  'routes/SettingsRouteAccountSummaries.ts': [
    selection,
    'providers/openai#OpenAIAccountSummary providers/selection/chatGPTServices#nativeChatGPTSelectionServices',
  ],
};
