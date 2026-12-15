import { providerSelectionStore } from './keychainSelectionStore';
import { nativeChatGPTSelectionServices } from './chatGPTServices';
import { selectedChatGPTAccountId } from './savedPlanAccount';
import type { ProviderSelection } from './types';

/** Validate only an already selected account. This proof never supplies
 * catalog availability, consent or a replacement for the captured selection. */
export async function warmAccountSelection(
  model: ProviderSelection,
  witness: (() => boolean) | undefined,
  signal: AbortSignal,
) {
  const account = selectedChatGPTAccountId(model);
  if (!account || !witness?.()) return;
  const current = () => !signal.aborted && witness();
  function assertCurrent() {
    if (!current()) throw new Error('Conversation selection cancelled.');
  }
  assertCurrent();
  const saved = await providerSelectionStore.load();
  assertCurrent();
  if (saved?.providerId !== model.providerId || saved.modelId !== model.modelId)
    return; // An already changed saved selection still follows the original strict path.
  const summary =
    await nativeChatGPTSelectionServices.loadAccountSummary(account);
  assertCurrent();
  if (
    summary?.issuedClientID !== account ||
    !summary.hasDirectPlanAccess ||
    summary.requiresSignIn
  )
    throw new Error('The conversation account is unavailable.');
  return { current, assertCurrent };
}
