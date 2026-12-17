export const catalogDecisionsModel = 'gemini-decision-2';
export const geminiDecisionsProvider = 'gemini-api';

export function isCatalogDecisionsModel(providerId: string, modelId: string) {
  return (
    providerId === geminiDecisionsProvider &&
    (modelId === catalogDecisionsModel || modelId === 'gemini-decision-1')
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
