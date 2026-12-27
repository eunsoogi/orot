import type { LanguageModelProvider } from '@orot/model-runtime';
import { directFilePort } from '../../providers/directFilePort';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import { isSafeModelId } from '../../providers/apiKey/wireJson';
import type { ProviderSelectionOption } from '../../providers/selection/types';
import type { SettingsConsentPermission } from './settingsConsentGrant';
import { settingsConsentRecipient } from './settingsConsentRecipient';

/** What of a selected file reaches the model that answers about it. */
export type SelectedFileTransfer = 'original' | 'extracted_text';

/**
 * Distinct Settings consent scopes for user-selected PDF or UTF-8 TXT files.
 * Photo consent (`conversation_direct_photo`) never grants a file, and each
 * policy grants only its own transfer. Both new policies allow the file to
 * repeat in the requests that answer one question, never in a later question.
 */
const purpose = 'conversation_selected_file';
const documentCategories = Object.freeze([
  'selected_file_document',
  'selected_file_question',
]);
export const selectedFileConsentScopes = Object.freeze({
  original: Object.freeze({
    purpose,
    policyVersion: 'selected-inline-document-per-question-v2',
    dataCategories: documentCategories,
  }),
  extracted_text: Object.freeze({
    purpose,
    policyVersion: 'selected-file-extracted-text-per-question-v1',
    dataCategories: Object.freeze([
      'selected_file_extracted_text',
      'selected_file_question',
    ]),
  }),
});

/** Described one transfer of the original. A stored row stays readable so the
 * other permissions of its grant survive, but no request is ever covered by it. */
const singleTransferScope = Object.freeze({
  purpose,
  policyVersion: 'selected-inline-document-with-local-question-v1',
  dataCategories: documentCategories,
});

const scopePayload = (policyVersion: string) =>
  Object.freeze({
    messages: Object.freeze([
      Object.freeze({ role: 'user' as const, content: policyVersion }),
    ]),
  });
/** Metadata-only authority descriptors, never the file or a request body. */
export const selectedFileScopePayloads = Object.freeze({
  original: scopePayload(selectedFileConsentScopes.original.policyVersion),
  extracted_text: scopePayload(
    selectedFileConsentScopes.extracted_text.policyVersion,
  ),
});

const noSources = Object.freeze({ sourceKinds: Object.freeze([]) });
export const selectedFilePermissions: Readonly<
  Record<SelectedFileTransfer, SettingsConsentPermission>
> = Object.freeze({
  original: Object.freeze({
    ...selectedFileConsentScopes.original,
    ...noSources,
  }),
  extracted_text: Object.freeze({
    ...selectedFileConsentScopes.extracted_text,
    ...noSources,
  }),
});

const knownScopes = [
  selectedFileConsentScopes.original,
  selectedFileConsentScopes.extracted_text,
  singleTransferScope,
];

export function isSelectedFilePurpose(value: unknown) {
  return value === purpose;
}

export function isSelectedFileConsentScope(value: unknown, policy: unknown) {
  return (
    value === purpose &&
    knownScopes.some(scope => scope.policyVersion === policy)
  );
}

/** The exact categories of a known policy, including the retired one. */
export function isExactSelectedFilePermission(
  permission: SettingsConsentPermission,
) {
  const scope = knownScopes.find(
    known => known.policyVersion === permission.policyVersion,
  );
  return (
    permission.purpose === purpose &&
    scope !== undefined &&
    !permission.sourceKinds.length &&
    permission.dataCategories.length === scope.dataCategories.length &&
    scope.dataCategories.every(category =>
      permission.dataCategories.includes(category),
    )
  );
}

/** Whether this provider could ever hold the policy. The live port of the
 * selected model still decides which transfer a request uses. */
export function isSelectedFilePolicyFor(
  providerId: string | undefined,
  policyVersion: string,
) {
  if (!providerId) return false;
  return policyVersion ===
    selectedFileConsentScopes.extracted_text.policyVersion
    ? settingsConsentRecipient(providerId) !== null
    : apiKeyProviderDescriptor(providerId)?.wire.inlineDocuments === true;
}

/** The permission a Settings review adds for the transfer it disclosed. */
export function reviewedSelectedFilePermissions(
  providerId: string | undefined,
  transfer: SelectedFileTransfer | undefined,
): readonly SettingsConsentPermission[] {
  if (!transfer) return [];
  const permission = selectedFilePermissions[transfer];
  return isSelectedFilePolicyFor(providerId, permission.policyVersion)
    ? [permission]
    : [];
}

/** A stored row may hold any policy its provider can have, including the
 * retired one, which stays readable but covers no request. */
export function isStorableSelectedFilePermission(
  permission: SettingsConsentPermission,
  providerId: string | undefined,
) {
  return (
    isExactSelectedFilePermission(permission) &&
    isSelectedFilePolicyFor(providerId, permission.policyVersion)
  );
}

/** Which current transfer a permission request names, if it is a valid pair. */
export function selectedFileRequestTransfer(
  identity: { readonly providerId: string; readonly modelId: string },
  policyVersion: string,
): SelectedFileTransfer | undefined {
  if (
    !isSafeModelId(identity.modelId) ||
    !isSelectedFilePolicyFor(identity.providerId, policyVersion)
  )
    return undefined;
  return policyVersion === selectedFileConsentScopes.original.policyVersion
    ? 'original'
    : policyVersion === selectedFileConsentScopes.extracted_text.policyVersion
      ? 'extracted_text'
      : undefined;
}

export type SelectedFileOption = Pick<
  ProviderSelectionOption,
  'modelId' | 'privacyBoundary'
> & {
  readonly provider: Pick<LanguageModelProvider, 'id'>;
};

/** Only the document capability the live adapter declares selects the original. */
export function selectedFileTransfer(option: {
  readonly provider: Pick<LanguageModelProvider, 'id'>;
  readonly modelId: string;
}): SelectedFileTransfer {
  const port = directFilePort(option.provider as LanguageModelProvider);
  return port?.model === option.modelId ? 'original' : 'extracted_text';
}

/** The transfer a Settings review discloses, or nothing when the file does not
 * leave the device or the receiving service is unknown. */
export function disclosedFileTransfer(
  option: SelectedFileOption,
): SelectedFileTransfer | undefined {
  if (option.privacyBoundary !== 'selected-context-remote') return undefined;
  const transfer = selectedFileTransfer(option);
  return isSelectedFilePolicyFor(
    option.provider.id,
    selectedFileConsentScopes[transfer].policyVersion,
  )
    ? transfer
    : undefined;
}
