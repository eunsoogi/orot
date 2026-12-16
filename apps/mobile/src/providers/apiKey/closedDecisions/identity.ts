export const catalogDecisionsModel = 'gemini-decision-2';
export const geminiDecisionsProvider = 'gemini-api';

export function isCatalogDecisionsModel(providerId: string, modelId: string) {
  return (
    providerId === geminiDecisionsProvider &&
    (modelId === catalogDecisionsModel || modelId === 'gemini-decision-1')
  );
}
