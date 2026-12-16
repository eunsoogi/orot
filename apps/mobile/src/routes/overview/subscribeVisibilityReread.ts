import { useEffect } from 'react';
import { subscribeConversationVisibility } from '../../storage/conversationVisibilityEvents';

/** Hiding a conversation removes the shown report at once, since a body
 * invalidated by a hide is not shown again; a restore or an unknown change
 * reads again and keeps the shown report until that read settles (#3172). */
export function subscribeVisibilityReread(
  invalidate: () => void,
  revalidate: () => void,
  observe?: Parameters<typeof subscribeConversationVisibility>[0],
) {
  return subscribeConversationVisibility((sessionId, change, owner) => {
    observe?.(sessionId, change, owner);
    if (change === 'hidden') invalidate();
    else revalidate();
  });
}

/** #3150: the latest saved report can live in any conversation, so hiding or
 * restoring any conversation reads again. */
export function useVisibilityReread(
  invalidate: () => void,
  revalidate: () => void,
  observe?: Parameters<typeof subscribeConversationVisibility>[0],
) {
  useEffect(
    () => subscribeVisibilityReread(invalidate, revalidate, observe),
    [invalidate, revalidate, observe],
  );
}
