import { t } from '../../i18n';
import type { OpenAIAccountSummary } from '../openai';
import { nativeChatGPTSelectionServices } from './chatGPTServices';
import type { SelectedAiResolverOptions } from './resolveSelectedAiProvider';
import { providerSelectionText } from './text';

export const checkingAccountSummary = providerSelectionText.chatGPTChecking;

/** Use a single read-only snapshot for both rows. A failed account read
 * must not block an independent local choice or start a sign-in flow. */
export function readSettingsAccountSummary(
  options?: SelectedAiResolverOptions,
) {
  const services = options?.chatGPTServices ?? nativeChatGPTSelectionServices;
  const accounts = Promise.resolve().then(() => services.listAccounts());
  return {
    options: {
      ...options,
      chatGPTServices: { ...services, listAccounts: () => accounts },
    },
    summary: accounts
      .then(summarizeAccounts)
      .catch(() => providerSelectionText.chatGPTAccountReadError),
  };
}

function summarizeAccounts(accounts: readonly OpenAIAccountSummary[]): string {
  if (accounts.length === 0) {
    return t('provider.selection.chatGPTNoLinkedAccounts');
  }

  const signInRequired = accounts.filter(account => account.requiresSignIn);
  const missingScope = accounts.filter(
    account => !account.requiresSignIn && !account.hasDirectPlanAccess,
  );
  // Connection is shown only when both login and the required plan access are confirmed.
  const connected =
    accounts.length - signInRequired.length - missingScope.length;

  if (accounts.length === 1) {
    const account = accounts[0];
    if (account?.requiresSignIn) {
      return providerSelectionText.chatGPTAccountSignedOut;
    }
    if (account && !account.hasDirectPlanAccess) {
      return providerSelectionText.chatGPTAccountMissingScope;
    }
  }
  if (connected === accounts.length) {
    return t('provider.selection.chatGPTAccountsConnected', {
      count: connected,
    });
  }
  return t('provider.selection.chatGPTAccountsOverview', {
    connected,
    signInRequired: signInRequired.length,
    missingScope: missingScope.length,
  });
}
