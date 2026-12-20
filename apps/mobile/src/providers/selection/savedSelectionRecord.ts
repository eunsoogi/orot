import { OPENAI_RESPONSES_PROVIDER_ID } from '../openAiResponses/openAiResponsesIdentity';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { createConsentGeneration } from '../../agent/execution/consentGeneration';
import { apiKeyProviderDescriptor } from '../apiKey/apiKeyProviderRegistry';
import { parseTitle } from './savedSelectionTitle';
import { declaredContextWindow } from './contextWindow';
import type {
  ProviderSelection,
  SavedSelectionTitle,
  SavedTextModel,
} from './types';

export function remoteConversationModel(providerId: string) {
  return (
    providerId === OPENAI_RESPONSES_PROVIDER_ID ||
    providerId.startsWith('chatgpt-plan:') ||
    apiKeyProviderDescriptor(providerId) !== undefined
  );
}

/** Choices whose conversation history can carry an app-owned summary: the
 * remote text routes and the on-device Apple model. A switch away and back
 * gives such a choice a new history generation. */
export function conversationSummaryModel(providerId: string) {
  return (
    remoteConversationModel(providerId) || providerId === APPLE_PROVIDER_ID
  );
}

type RecordFields = {
  selection: ProviderSelection | null;
  historyGeneration?: string;
  title?: SavedSelectionTitle;
  textModel?: SavedTextModel;
};

// The exact loaded pair carries a host-only receipt. It never adds fields to
// the selection used by consent, model requests or archived answers.
const receipts = new WeakMap<
  ProviderSelection,
  {
    generation?: string;
    isCurrent: () => boolean;
  }
>();

export function bindSavedSelection(
  record: RecordFields,
  current: (() => boolean) | null,
) {
  if (record.selection)
    receipts.set(record.selection, {
      generation: record.historyGeneration,
      isCurrent: current ?? (() => false),
    });
  return record.selection;
}

export function savedHistoryReceipt(selection: ProviderSelection) {
  return receipts.get(selection);
}

/** Bind the lifetime to the durable choice, including a switch away and back
 * without a single send on the other model. Refreshes preserve the receipt. */
export function encodeSelection(
  selection: ProviderSelection,
  previous?: RecordFields,
) {
  const same = previous && sameSelection(previous.selection, selection);
  const historyGeneration = same
    ? previous.historyGeneration
    : previous && conversationSummaryModel(selection.providerId)
      ? createConsentGeneration()
      : undefined;
  return JSON.stringify({
    ...selection,
    historyGeneration,
    presentation: same ? previous.title : undefined,
    textModel: same ? previous.textModel : undefined,
  });
}

/** Parse optional facts separately. A malformed capacity cannot invalidate
 * the selected pair or smuggle other fields into durable settings. */
export function parseTextModel(value: unknown): SavedTextModel | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const { epoch, contextWindowTokens, publicSearch, midTurnSteering } =
    value as Partial<SavedTextModel>;
  if (typeof epoch !== 'string' || !epoch || epoch.length > 128) return;
  return {
    epoch,
    ...declaredContextWindow(contextWindowTokens),
    ...(publicSearch === true ? { publicSearch } : {}),
    ...(midTurnSteering === true ? { midTurnSteering } : {}),
  };
}

export function sameSelection(
  left: ProviderSelection | null,
  right: ProviderSelection | null,
) {
  return (
    left?.providerId === right?.providerId && left?.modelId === right?.modelId
  );
}

function isIdentifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim() === value &&
    value.length > 0 &&
    value.length <= 1024
  );
}

export function parseSelection(value: string) {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const keys = Object.keys(record);
    if (
      keys.some(
        key =>
          ![
            'providerId',
            'modelId',
            'presentation',
            'textModel',
            'historyGeneration',
          ].includes(key),
      ) ||
      !keys.includes('providerId') ||
      !keys.includes('modelId') ||
      !isIdentifier(record.providerId) ||
      !isIdentifier(record.modelId)
    ) {
      return null;
    }
    const selection = {
      providerId: record.providerId,
      modelId: record.modelId,
    };
    return {
      selection,
      historyGeneration:
        typeof record.historyGeneration === 'string' &&
        /^[a-f0-9]{64}$/.test(record.historyGeneration)
          ? record.historyGeneration
          : undefined,
      title: parseTitle(record.presentation, selection),
      textModel: parseTextModel(record.textModel),
    };
  } catch {
    return null;
  }
}

export function requireSelection(value: ProviderSelection): ProviderSelection {
  if (!isIdentifier(value.providerId) || !isIdentifier(value.modelId)) {
    throw new Error('Provider and model identifiers are required.');
  }
  // Rebuild the allowlisted record so credentials or context cannot be copied into storage.
  return { providerId: value.providerId, modelId: value.modelId };
}
