export const geminiDecisionsModel = 'gemini-decision-2';
export const geminiDecisionsProvider = 'gemini-api';

export function isGeminiDecisionsModel(providerId: string, modelId: string) {
  return (
    providerId === geminiDecisionsProvider &&
    (modelId === geminiDecisionsModel || modelId === 'gemini-decision-1')
  );
}
