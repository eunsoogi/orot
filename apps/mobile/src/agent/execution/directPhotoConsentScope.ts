import type { LanguageModelProvider } from '@orot/model-runtime';
import { directPhotoPort } from '../../providers/directPhotoPort';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import { isSafeModelId } from '../../providers/apiKey/wireJson';
import type { ProviderSelectionOption } from '../../providers/selection/types';
import type { SettingsConsentPermission } from './settingsConsentGrant';

/** Raw photo pixels are neither OCR, model history, nor general record evidence. */
const previousGroupPolicyVersion =
  'selected-inline-photo-group-with-local-reply-v3';
const legacyPolicyVersion = 'selected-inline-image-with-local-reply-v2';

export const directPhotoConsentScope = Object.freeze({
  purpose: 'conversation_direct_photo',
  policyVersion: 'selected-inline-photo-group-with-local-caption-v4',
  dataCategories: Object.freeze([
    'selected_photo_image',
    'selected_photo_question',
  ]),
});

export const previousGroupDirectPhotoConsentScope = Object.freeze({
  ...directPhotoConsentScope,
  policyVersion: previousGroupPolicyVersion,
});

export const legacyDirectPhotoConsentScope = Object.freeze({
  ...directPhotoConsentScope,
  policyVersion: legacyPolicyVersion,
});

/** Internal metadata-only authority descriptors, never the native request body. */
const scopePayload = (policyVersion: string) =>
  Object.freeze({
    messages: Object.freeze([
      Object.freeze({
        role: 'user' as const,
        content: policyVersion,
      }),
    ]),
  });

export const directPhotoScopePayload = scopePayload(
  directPhotoConsentScope.policyVersion,
);
export const previousGroupDirectPhotoScopePayload = scopePayload(
  previousGroupPolicyVersion,
);
export const legacyDirectPhotoScopePayload = scopePayload(legacyPolicyVersion);

// Durable permission metadata is insufficient for dispatch. The live provider
// must also own an exact, catalog-backed model port when reviewed and when sent.
export function isDirectPhotoPair(providerId: string, modelId: string) {
  const descriptor = apiKeyProviderDescriptor(providerId);
  if (descriptor)
    return !!descriptor.wire.photoRequest && isSafeModelId(modelId);
  return (
    providerId.startsWith('chatgpt-plan:') &&
    providerId.endsWith(':' + modelId) &&
    (modelId === 'gpt-6.2-sol' || modelId === 'gpt-6.2-astra')
  );
}

export const directPhotoPermission: SettingsConsentPermission = Object.freeze({
  ...directPhotoConsentScope,
  sourceKinds: Object.freeze([]),
});

export function isDirectPhotoConsentScope(purpose: unknown, policy: unknown) {
  return (
    purpose === directPhotoConsentScope.purpose &&
    (policy === directPhotoConsentScope.policyVersion ||
      policy === previousGroupPolicyVersion ||
      policy === legacyPolicyVersion)
  );
}

export function isExactDirectPhotoPermission(
  permission: SettingsConsentPermission,
) {
  return (
    isDirectPhotoConsentScope(permission.purpose, permission.policyVersion) &&
    !permission.sourceKinds.length &&
    permission.dataCategories.length ===
      directPhotoPermission.dataCategories.length &&
    directPhotoPermission.dataCategories.every(category =>
      permission.dataCategories.includes(category),
    )
  );
}

export type DirectPhotoOption = Pick<
  ProviderSelectionOption,
  'modelId' | 'privacyBoundary'
> & {
  readonly provider: Pick<LanguageModelProvider, 'id'>;
};

export function canDiscloseDirectPhoto(option: DirectPhotoOption) {
  if (
    option.privacyBoundary !== 'selected-context-remote' ||
    !isDirectPhotoPair(option.provider.id, option.modelId)
  )
    return false;
  // Identity-only lookup: a synthetic object with the correct ID cannot mint an adapter.
  const capability = directPhotoPort(option.provider as LanguageModelProvider);
  return capability?.model === option.modelId;
}
