import {
  cancelOpenAISignIn,
  listOpenAIAccounts,
  listOpenAIPlanModels,
  loadOpenAIAccountSummary,
  signOutFromOpenAI,
  signInToOpenAI,
} from '../openai';

export interface ChatGPTSelectionServices {
  readonly listAccounts: typeof listOpenAIAccounts;
  readonly listModels: typeof listOpenAIPlanModels;
  readonly signIn: typeof signInToOpenAI;
  readonly signOut: typeof signOutFromOpenAI;
  readonly cancelSignIn: typeof cancelOpenAISignIn;
}

export const nativeChatGPTSelectionServices: ChatGPTSelectionServices & {
  readonly loadAccountSummary: typeof loadOpenAIAccountSummary;
} = {
  loadAccountSummary: loadOpenAIAccountSummary,
  listAccounts: listOpenAIAccounts,
  listModels: listOpenAIPlanModels,
  signIn: signInToOpenAI,
  signOut: signOutFromOpenAI,
  cancelSignIn: cancelOpenAISignIn,
};

const accountChangeListeners = new Set<() => void>();

/** Signals retained provider routes that a ChatGPT sign-in or sign-out ran. */
export function notifyChatGPTAccountChanged(): void {
  for (const listener of accountChangeListeners) listener();
}

export function subscribeChatGPTAccountChanges(
  listener: () => void,
): () => void {
  accountChangeListeners.add(listener);
  return () => {
    accountChangeListeners.delete(listener);
  };
}
