import { useEffect } from 'react';
import { subscribeConversationVisibility } from '../../storage/conversationVisibilityEvents';

/** Deleting a conversation removes the shown report at once; an unknown change
 * reads again and keeps the shown report until that read settles (#3172). */
export function subscribeVisibilityReread(
  invalidate: () => void,
  revalidate: () => void,
  observe?: Parameters<typeof subscribeConversationVisibility>[0],
) {
  return subscribeConversationVisibility((sessionId, change, owner) => {
    observe?.(sessionId, change, owner);
    if (change === 'deleted') invalidate();
    else revalidate();
  });
}

/** #3150: the latest saved report can live in any conversation, so deleting or changing any conversation reads again. */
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
