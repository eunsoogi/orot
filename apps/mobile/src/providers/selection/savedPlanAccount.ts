import type { ProviderSelection } from './types';

const CHATGPT_PROVIDER_PREFIX = 'chatgpt-plan:';

/** An account-bound witness is required even for a malformed Plan id. A
 * usable account additionally needs the exact saved model suffix below. */
export function requiresPlanAccount(providerId: string): boolean {
  return providerId.startsWith(CHATGPT_PROVIDER_PREFIX);
}

export function selectedChatGPTAccountId(
  selection: ProviderSelection,
): string | undefined {
  if (!requiresPlanAccount(selection.providerId)) return undefined;
  const modelSuffix = `:${selection.modelId}`;
  if (!selection.providerId.endsWith(modelSuffix)) return undefined;
  const accountId = selection.providerId.slice(
    CHATGPT_PROVIDER_PREFIX.length,
    -modelSuffix.length,
  );
  return accountId.trim() === accountId && accountId.length > 0
    ? accountId
    : undefined;
}
