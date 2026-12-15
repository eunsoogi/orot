import { applePrivateCloudComputeProvider } from '../apple';
import {
  createAppleSelectionOption,
  createChatGPTSelectionOptions,
} from '../selection/options';
import { APPLE_PCC_MODEL_ID } from '../selection/privateCloudCompute';
import type { ProviderSelectionOption } from '../selection/types';

// Prompt tests use selected capabilities without querying a device or account.
export const localSummaryOption = createAppleSelectionOption('available');
export const privateCloudOption: ProviderSelectionOption = {
  provider: applePrivateCloudComputeProvider,
  modelId: APPLE_PCC_MODEL_ID,
  displayName: 'Synthetic private cloud',
  privacyBoundary: 'selected-context-remote',
  availability: { status: 'available' },
};
export const remoteSummaryOption = createChatGPTSelectionOptions(
  'synthetic-account',
  [{ slug: 'synthetic-model', displayName: 'Synthetic model' }],
)[0]!;
