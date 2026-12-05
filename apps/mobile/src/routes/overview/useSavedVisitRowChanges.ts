import { useEffect, type MutableRefObject } from 'react';
import { subscribeConversationVisibility } from '../../storage/conversationVisibilityEvents';
import { subscribeVisitQuestionRemovals } from '../../storage/visitQuestionRemovalLog';
import {
  removesSavedQuestion,
  restsOnSession,
  type HeldChanges,
} from './savedVisitPreviewDeletion';
import type { Published } from './useOverviewSavedVisitPreview';

/** Keep the saved Visit card equal to its saved question rows. A commit that
 * removed a shown row (by any source's storage rule) withdraws the card and
 * reads again; one during a read is held and judged on its result before
 * publishing. A conversation hide or restore removes no row but decides
 * whether its previous AI results can be read: a card resting on that
 * conversation reads again in place, and a card that cannot be read reads
 * once more when a conversation is restored. Other changes need no read. */
export function useSavedVisitRowChanges(
  settled: MutableRefObject<boolean>,
  shown: MutableRefObject<Published | undefined>,
  held: MutableRefObject<HeldChanges>,
  changed: () => void,
  withdraw: () => void,
) {
  useEffect(() => {
    const stops = [
      // `ids` is undefined when removals may have been lost.
      subscribeVisitQuestionRemovals(ids => {
        const current = shown.current;
        if (!settled.current) {
          if (ids) ids.forEach(id => held.current.removed.add(id));
          else held.current.lost = true;
          held.current.events++;
        } else if (
          current?.status === 'populated' &&
          (!ids || removesSavedQuestion(current.saved, ids))
        )
          withdraw();
      }),
      subscribeConversationVisibility((session, change) => {
        const current = shown.current;
        if (!settled.current) {
          held.current.sessions.push(session);
          // A hide cannot make a failed read succeed; it is judged against a
          // ready result only through the sessions it rests on.
          if (change !== 'hidden') held.current.events++;
        } else if (
          // A hide cannot make an unavailable card readable; any restore
          // (or a change of unknown kind) may, whichever source it was.
          current?.status === 'unavailable'
            ? change !== 'hidden'
            : current?.status === 'populated' &&
              restsOnSession(current.saved, session)
        )
          changed();
      }),
    ];
    return () => stops.forEach(stop => stop());
  }, [changed, held, settled, shown, withdraw]);
}
