import type { LanguageModelProvider } from '@orot/model-runtime';
import { directFilePort } from '../../providers/directFilePort';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import { isSafeModelId } from '../../providers/apiKey/wireJson';
import type { ProviderSelectionOption } from '../../providers/selection/types';
import type { SettingsConsentPermission } from './settingsConsentGrant';

/**
 * Distinct Settings consent scope for user-selected PDF or UTF-8 TXT files.
 * Photo consent (`conversation_direct_photo`) never grants selected-file transfer.
 */
export const selectedFileConsentScope = Object.freeze({
  purpose: 'conversation_selected_file',
  policyVersion: 'selected-inline-document-with-local-question-v1',
  dataCategories: Object.freeze([
    'selected_file_document',
    'selected_file_question',
  ]),
});

export const selectedFileScopePayload = Object.freeze({
  messages: Object.freeze([
    Object.freeze({
      role: 'user' as const,
      content: selectedFileConsentScope.policyVersion,
    }),
  ]),
});

export const selectedFilePermission: SettingsConsentPermission = Object.freeze({
  ...selectedFileConsentScope,
  sourceKinds: Object.freeze([]),
});

export function isSelectedFilePair(providerId: string, modelId: string) {
  const descriptor = apiKeyProviderDescriptor(providerId);
  return Boolean(descriptor?.wire.documentRequest && isSafeModelId(modelId));
}

export function isSelectedFileConsentScope(purpose: unknown, policy: unknown) {
  return (
    purpose === selectedFileConsentScope.purpose &&
    policy === selectedFileConsentScope.policyVersion
  );
}

export function isExactSelectedFilePermission(
  permission: SettingsConsentPermission,
) {
  return (
    isSelectedFileConsentScope(permission.purpose, permission.policyVersion) &&
    !permission.sourceKinds.length &&
    permission.dataCategories.length ===
      selectedFilePermission.dataCategories.length &&
    selectedFilePermission.dataCategories.every(category =>
      permission.dataCategories.includes(category),
    )
  );
}

export type SelectedFileOption = Pick<
  ProviderSelectionOption,
  'modelId' | 'privacyBoundary'
> & {
  readonly provider: Pick<LanguageModelProvider, 'id'>;
};

export function canDiscloseSelectedFile(option: SelectedFileOption) {
  if (
    option.privacyBoundary !== 'selected-context-remote' ||
    !isSelectedFilePair(option.provider.id, option.modelId)
  ) {
    return false;
  }
  const port = directFilePort(option.provider as LanguageModelProvider);
  return port?.model === option.modelId;
}
