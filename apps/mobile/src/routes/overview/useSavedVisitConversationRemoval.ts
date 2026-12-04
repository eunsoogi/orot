import { useEffect, type MutableRefObject } from 'react';
import { usesGeneratedSources } from '../../aiFeatures/integration/savedVisitQuestionCommitFence';
import { subscribeConversationVisibility } from '../../storage/conversationVisibilityEvents';
import {
  conversationRemoval,
  type HeldDeletion,
} from './savedVisitPreviewDeletion';
import type { Published } from './useOverviewSavedVisitPreview';

/** Apply a committed conversation hide or removal to the saved Visit card.
 * The event names no IDs, so it matters only to questions that rest on a
 * previous AI result: a shown card reads again in place, and a read in flight
 * holds it to be judged on its result before publishing. */
export function useConversationRemoval(
  settled: MutableRefObject<boolean>,
  shown: MutableRefObject<Published | undefined>,
  held: MutableRefObject<HeldDeletion[]>,
  changed: () => void,
) {
  useEffect(
    () =>
      subscribeConversationVisibility(() => {
        const current = shown.current;
        if (!settled.current) held.current.push(conversationRemoval);
        else if (
          current?.status === 'populated' &&
          usesGeneratedSources(current.saved.questions)
        )
          changed();
      }),
    [changed, held, settled, shown],
  );
}
