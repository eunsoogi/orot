import { parseTitle } from './savedSelectionTitle';
import { declaredContextWindow } from './contextWindow';
import type { ProviderSelection, SavedTextModel } from './types';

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
          !['providerId', 'modelId', 'presentation', 'textModel'].includes(key),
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
