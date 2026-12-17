/** Public Responses API is distinct from ChatGPT Plan, Decisions and Live Voice. */
export const OPENAI_RESPONSES_PROVIDER_ID = 'openai-api-responses';
export const OPENAI_RESPONSES_RECIPIENT = 'OpenAI API';
/** Provider model IDs are opaque. Discovery determines the Menu list. */
export function isResponsesCatalogModelId(id: unknown): id is string {
  return typeof id === 'string' && /^[\x21-\x7e]{1,200}$/u.test(id);
}

export const menuResponsesCatalogIds = (ids: readonly unknown[]) => [
  ...new Set(ids.filter(isResponsesCatalogModelId)),
];
