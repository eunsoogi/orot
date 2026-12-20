export const catalogDecisionsModel = 'gemini-decision-2';
export const geminiDecisionsProvider = 'gemini-api';
export type GeminiDecisionsModel =
  typeof catalogDecisionsModel | 'gemini-decision-1';

/** The dedicated endpoint accepts these documented choice models only. Exact
 * account membership is established separately from this protocol check. */
export function isGeminiDecisionsModel(
  value: unknown,
): value is GeminiDecisionsModel {
  return value === catalogDecisionsModel || value === 'gemini-decision-1';
}

export function isCatalogDecisionsModel(
  providerId: string,
  modelId: unknown,
): modelId is GeminiDecisionsModel {
  return (
    providerId === geminiDecisionsProvider && isGeminiDecisionsModel(modelId)
  );
}

/** A general Gemini grant must not become a closed classification grant.
 * Keep the stored pair intact; an explicit Decisions selection is required. */
export function isGenericGeminiSelection(providerId: string, modelId: string) {
  return (
    providerId === geminiDecisionsProvider &&
    !isCatalogDecisionsModel(providerId, modelId)
  );
}
