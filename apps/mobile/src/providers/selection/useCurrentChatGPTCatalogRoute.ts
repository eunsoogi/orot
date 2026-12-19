import { useEffect, useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { OpenAIAccountSummary } from '../openai';
import type { ChatGPTPlanModelDescriptor } from '@orot/provider-openai';
import type { ChatGPTSelectionServices } from './chatGPTServices';
import type { ProviderSelectionOption } from './types';

/** Chase the owning account, not the captured render of a late listing. */
export function useCurrentChatGPTCatalogRoute(accountID: string | null) {
  const current = useRef({ accountID, mounted: false, revision: 0 });
  if (current.current.accountID !== accountID) {
    current.current.accountID = accountID;
    current.current.revision++;
  }
  useEffect(() => {
    const owner = current.current;
    owner.mounted = true;
    return () => {
      owner.mounted = false;
      owner.revision++;
    };
  }, []);
  return (expected: string) => {
    const owner = current.current;
    const revision = owner.revision;
    return () =>
      owner.mounted &&
      owner.accountID === expected &&
      owner.revision === revision;
  };
}

export interface ChatGPTSelectionActionsOptions {
  readonly accountListError: boolean;
  readonly accountListReady: boolean;
  readonly accounts: readonly OpenAIAccountSummary[];
  readonly appleOption: ProviderSelectionOption | null;
  readonly chatGPTServices: ChatGPTSelectionServices;
  readonly refreshAccounts: (
    preferredID?: string,
  ) => Promise<readonly OpenAIAccountSummary[]>;
  readonly selectedAccountID: string | null;
  readonly captureCatalogRefresh?: (account: string) => Promise<
    | {
        current: () => boolean;
        remember: (
          models: readonly ChatGPTPlanModelDescriptor[],
        ) => Promise<void>;
      }
    | undefined
  >;
  readonly setAccountListError: Dispatch<SetStateAction<boolean>>;
  readonly setAccounts: Dispatch<
    SetStateAction<readonly OpenAIAccountSummary[]>
  >;
  readonly setOptions: Dispatch<
    SetStateAction<readonly ProviderSelectionOption[]>
  >;
}
