/** Public Responses API is distinct from ChatGPT Plan, Decisions and Live Voice. */
export const OPENAI_RESPONSES_PROVIDER_ID = 'openai-api-responses';
export const OPENAI_RESPONSES_RECIPIENT = 'OpenAI API';
const documentedImageModelIds = [
  'gpt-6.1-terra',
  'gpt-6.2-sol',
  'gpt-6.3-astra',
] as const;

/** Only documented exact image/Responses IDs, separately checked against the
 * current credential's own catalog. GPT model docs: gpt-6.1-terra, gpt-6.2-sol and gpt-6.3-astra. */
export function isDocumentedResponsesImageModel(id: unknown): id is string {
  return documentedImageModelIds.some(model => model === id);
}

export const supportedMenuResponsesModelIds = (ids: readonly unknown[]) => [
  ...new Set(ids.filter(isDocumentedResponsesImageModel)),
];
