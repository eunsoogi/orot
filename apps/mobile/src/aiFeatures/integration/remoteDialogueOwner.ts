import { savedHistoryReceipt } from '../../providers/selection/savedSelectionRecord';
import { settingsConsentCredential } from '../../agent/execution/settingsConsentCredential';
import { conversationContextRouteKey } from './conversationContextRoute';

type Selected = Parameters<typeof conversationContextRouteKey>[0];
/** The route generation of the dialogue, and how many of its turns the
 * summary stands for. Saved with a request that can continue later. */
export type RemoteDialogueProof = {
  generation: string;
  covered: number;
};

/** One owner for every model: the saved choice and its credential. */
export async function remoteDialogueOwner(
  selected: Selected,
): Promise<{ routeKey: string; isCurrent: () => boolean } | undefined> {
  // A legacy selection can still run through the original protected reader
  // and its consent gate. An unreadable epoch can never grant a checkpoint.
  const credential = await settingsConsentCredential(
    selected.provider.id,
  ).catch(() => null);
  const routeKey = await conversationContextRouteKey(
    selected,
    async () => credential,
  );
  const choice = savedHistoryReceipt(selected.selection);
  if (routeKey && credential)
    return {
      routeKey,
      isCurrent: () =>
        credential.isCurrent() && (!choice || choice.isCurrent()),
    };
}
