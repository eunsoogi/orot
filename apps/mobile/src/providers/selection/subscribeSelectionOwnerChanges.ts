import { apiKeyCredentialStore } from '../apiKey/apiKeyCredentialStore';
import { apiKeyProviders } from '../apiKey/apiKeyProviderRegistry';
import { chatGPTCredentialMutation } from '../chatGPTConsentIdentity';
import { subscribeChatGPTAccountChanges } from './chatGPTServices';
import { providerSelectionStore } from './keychainSelectionStore';

type Observe = (listener: () => void) => () => void;

/** Watch the selected pair and all credential owners without loading a model,
 * account or key. A feature may attach narrower consent and data lifetimes.
 * Register both the start of a credential mutation and the account notification:
 * either may arrive alone, including a failed sign-out. */
export function subscribeSelectionOwnerChanges(
  listener: () => void,
  ...scope: readonly Observe[]
): () => void {
  const releases: Array<() => void> = [];
  const dispose = () => {
    for (const release of releases.splice(0)) release();
  };
  try {
    releases.push(providerSelectionStore.subscribeChanges(listener));
    releases.push(subscribeChatGPTAccountChanges(listener));
    releases.push(chatGPTCredentialMutation.subscribe(listener));
    for (const observe of scope) releases.push(observe(listener));
    for (const descriptor of apiKeyProviders)
      releases.push(apiKeyCredentialStore(descriptor).subscribe(listener));
  } catch (error) {
    // An acquisition that fails part way through never hands a disposer to its caller.
    dispose();
    throw error;
  }
  return dispose;
}
