import { providerFailure, type ImageInputPort } from '@orot/model-runtime';
import { sendPhotosThroughModel } from '../../../aiFeatures/integration/photoModelSend';
import type { ConversationPhotoInput } from '../../../aiFeatures/integration/conversationModelPhotoInput';
import {
  readGeminiDecisionCatalog,
  subscribeGeminiDecisionCatalog,
} from './decisionCatalog';
import { hasGeminiDecisionsNativePort } from './transport';
import { apiKeyCredentialStore } from '../apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../../selection/types';
import { classifyGeminiMealPhotos } from './closedDecisionPorts';
import { catalogDecisionsModel, geminiDecisionsProvider } from './identity';

export const catalogDietDecisionsFamily = {
  id: 'gemini-decisions',
  label: 'Google Cloud API (Decisions)',
} as const;
const descriptor = () => apiKeyProviderDescriptor(geminiDecisionsProvider);
const nativeReady = () => hasGeminiDecisionsNativePort('meal-photo');
const ownerFor = () => {
  const vendor = descriptor();
  return vendor && apiKeyCredentialStore(vendor);
};

const dietOptions = new WeakMap<ProviderSelectionOption, () => boolean>();

export function subscribeCatalogDietDecisions(listener: () => void) {
  const stopKey = ownerFor()?.subscribe(listener, listener);
  const stopCatalog = subscribeGeminiDecisionCatalog(listener);
  return () => {
    stopKey?.();
    stopCatalog();
  };
}

/** The officially documented fixed model is exposed only with a live Keychain
 * owner and the actual native method. This does not imply server entitlement. */
export async function loadCatalogDietDecisionsOption(): Promise<
  ProviderSelectionOption | undefined
> {
  if (!nativeReady()) return;
  const vendor = descriptor();
  const credential = await ownerFor()?.consentCredential();
  if (!vendor || !credential?.isCurrent() || !nativeReady()) return;
  const catalog = await readGeminiDecisionCatalog(credential);
  if (!catalog?.isCurrent()) return;
  const option: ProviderSelectionOption = {
    modelId: catalogDecisionsModel,
    displayName: catalog.row.displayName,
    catalogGroup: {
      id: catalogDietDecisionsFamily.id,
      title: catalogDietDecisionsFamily.label,
    },
    privacyBoundary: 'selected-context-remote',
    recipient: vendor.recipient,
    billingEntity: vendor.billingEntity,
    availability: { status: 'available' },
    provider: {
      kind: 'language-model',
      id: geminiDecisionsProvider,
      displayName: catalogDietDecisionsFamily.label,
      capabilities: {
        inputTypes: ['image'],
        streaming: false,
        structuredOutput: true,
        toolCalling: false,
      },
      async generate() {
        return providerFailure({
          code: 'unsupported_input',
          message: 'Use the closed meal photo classification route.',
          retryable: false,
        });
      },
    },
  };
  dietOptions.set(option, catalog.isCurrent);
  return option;
}

export function isCatalogDietDecisionsOption(option: ProviderSelectionOption) {
  return (
    option.modelId === catalogDecisionsModel &&
    dietOptions.get(option)?.() === true &&
    nativeReady()
  );
}

/** The existing classifyDay graph checks its exact day-photo receipt and source
 * for this target. It supplies its live consent revision and cancellation in
 * the shared send input; this port additionally owns the key and model. */
export async function resolveCatalogDietDecisions(
  selected: ProviderSelection,
  selectionCurrent: () => boolean,
): Promise<ConversationPhotoInput> {
  if (
    !nativeReady() ||
    selected.providerId !== geminiDecisionsProvider ||
    selected.modelId !== catalogDecisionsModel ||
    !selectionCurrent()
  )
    return { status: 'unavailable' };
  const vendor = descriptor();
  const credential = await ownerFor()?.consentCredential();
  if (!vendor || !credential) return { status: 'unavailable' };
  const catalog = await readGeminiDecisionCatalog(credential);
  if (!catalog) return { status: 'unavailable' };
  const owns = () => selectionCurrent() && catalog.isCurrent() && nativeReady();
  if (!owns()) return { status: 'unavailable' };
  const port: ImageInputPort = {
    model: selected.modelId,
    destination: 'remote',
    async send({
      jpegBase64s,
      signal,
      isCurrent,
      beforeNativeStart,
      onFailure,
    }) {
      const current = () => !signal.aborted && owns() && isCurrent();
      if (!current()) return null;
      const verdicts = await classifyGeminiMealPhotos(jpegBase64s, {
        selected,
        approvedCredentialEpoch: credential.epoch,
        signal,
        current,
        beforeNativeStart: () => current() && beforeNativeStart?.() !== false,
      });
      if (!current()) return null;
      if (verdicts?.status === 'complete')
        return JSON.stringify({ decisions: verdicts.decisions });
      if (verdicts?.status === 'refused')
        onFailure?.({
          code: 'safety_refusal',
          message: 'Photo classification refused.',
          retryable: false,
        });
      return null;
    },
  };
  return Object.freeze({
    status: 'supported',
    providerId: selected.providerId,
    modelId: selected.modelId,
    providerName: catalogDietDecisionsFamily.label,
    modelName: catalog.row.displayName,
    recipient: vendor.recipient,
    destination: 'remote',
    send: (input: Parameters<typeof sendPhotosThroughModel>[1]) =>
      sendPhotosThroughModel(port, {
        ...input,
        isCurrent: () => owns() && input.isCurrent(),
      }),
  } as const);
}
