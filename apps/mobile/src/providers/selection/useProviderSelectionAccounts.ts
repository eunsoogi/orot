import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { OpenAIAccountSummary } from '../openai';
import type { ChatGPTSelectionServices } from './chatGPTServices';
import { chatGPTCredentialMutation } from '../chatGPTConsentIdentity';
import { sortAccounts } from './flowHelpers';
import type { ProviderSelectionOption } from './types';

interface UseProviderSelectionAccountsOptions {
  readonly chatGPTServices: ChatGPTSelectionServices;
  readonly loadAppleOption: () => Promise<ProviderSelectionOption>;
  readonly refreshKey: number;
}

interface ProviderSelectionAccountState {
  readonly appleOption: ProviderSelectionOption | null;
  readonly options: readonly ProviderSelectionOption[];
  readonly setOptions: Dispatch<
    SetStateAction<readonly ProviderSelectionOption[]>
  >;
  readonly accounts: readonly OpenAIAccountSummary[];
  readonly selectedAccountID: string | null;
  readonly setSelectedAccountID: Dispatch<SetStateAction<string | null>>;
  readonly accountListReady: boolean;
  readonly accountListError: boolean;
  readonly setAccountListError: Dispatch<SetStateAction<boolean>>;
  readonly setAccounts: Dispatch<
    SetStateAction<readonly OpenAIAccountSummary[]>
  >;
  readonly refreshAccounts: (
    preferredID?: string,
  ) => Promise<readonly OpenAIAccountSummary[]>;
}

/** Owns linked-account and model-catalog state, refreshing it after account-route return. */
export function useProviderSelectionAccounts({
  chatGPTServices,
  loadAppleOption,
  refreshKey,
}: UseProviderSelectionAccountsOptions): ProviderSelectionAccountState {
  const [appleOption, setAppleOption] =
    useState<ProviderSelectionOption | null>(null);
  const [options, setOptions] = useState<readonly ProviderSelectionOption[]>(
    [],
  );
  const [accounts, setAccounts] = useState<readonly OpenAIAccountSummary[]>([]);
  const [selectedAccountID, setSelectedAccountID] = useState<string | null>(
    null,
  );
  const [accountListReady, setAccountListReady] = useState(false);
  const [accountListError, setAccountListError] = useState(false);
  const previousPorts = useRef({ chatGPTServices, loadAppleOption });
  const credentialRevision = useRef(0);

  useEffect(
    () =>
      chatGPTCredentialMutation.subscribe(() => {
        // Actual credential change owns retirement across both Settings routes.
        credentialRevision.current++;
        setOptions(current =>
          current.filter(option => option.privacyBoundary === 'on-device'),
        );
        setAccounts([]);
        setSelectedAccountID(null);
      }),
    [],
  );

  useEffect(() => {
    let mounted = true;
    const previous = previousPorts.current;
    previousPorts.current = { chatGPTServices, loadAppleOption };
    if (
      previous.chatGPTServices !== chatGPTServices ||
      previous.loadAppleOption !== loadAppleOption
    ) {
      setAppleOption(null);
      setOptions([]);
      setAccounts([]);
      setSelectedAccountID(null);
    }
    const revision = credentialRevision.current;
    setAccountListError(false);
    setAccountListReady(false);
    loadAppleOption()
      .then(option => {
        if (!mounted) return;
        setAppleOption(option);
        // Availability and the authenticated catalog arrive independently.
        setOptions(current => [
          option,
          ...current.filter(item => item.privacyBoundary !== 'on-device'),
        ]);
      })
      .catch(() => undefined);
    chatGPTServices
      .listAccounts()
      .then(nextAccounts => {
        if (!mounted || credentialRevision.current !== revision) return;
        const sorted = sortAccounts(nextAccounts);
        setAccounts(sorted);
        setOptions(current =>
          current.filter(
            option =>
              option.privacyBoundary === 'on-device' ||
              sorted.some(
                account =>
                  account.hasDirectPlanAccess &&
                  !account.requiresSignIn &&
                  option.provider.id.startsWith(
                    `chatgpt-plan:${account.issuedClientID}:`,
                  ),
              ),
          ),
        );
        setSelectedAccountID(current =>
          sorted.some(account => account.issuedClientID === current)
            ? current
            : sorted.length === 1
              ? (sorted[0]?.issuedClientID ?? null)
              : null,
        );
      })
      .catch(() => {
        if (mounted) setAccountListError(true);
      })
      .finally(() => {
        if (mounted) setAccountListReady(true);
      });
    return () => {
      mounted = false;
    };
  }, [chatGPTServices, loadAppleOption, refreshKey]);

  const refreshAccounts = useCallback(
    async (preferredID?: string): Promise<readonly OpenAIAccountSummary[]> => {
      const revision = credentialRevision.current;
      const nextAccounts = sortAccounts(await chatGPTServices.listAccounts());
      if (credentialRevision.current !== revision)
        throw new Error('Linked account ownership changed.');
      setAccounts(nextAccounts);
      setSelectedAccountID(currentID => {
        if (
          preferredID &&
          nextAccounts.some(account => account.issuedClientID === preferredID)
        ) {
          return preferredID;
        }
        return nextAccounts.some(
          account => account.issuedClientID === currentID,
        )
          ? currentID
          : nextAccounts.length === 1
            ? (nextAccounts[0]?.issuedClientID ?? null)
            : null;
      });
      setAccountListError(false);
      return nextAccounts;
    },
    [chatGPTServices],
  );

  return {
    appleOption,
    options,
    setOptions,
    accounts,
    selectedAccountID,
    setSelectedAccountID,
    accountListReady,
    accountListError,
    setAccountListError,
    setAccounts,
    refreshAccounts,
  };
}
