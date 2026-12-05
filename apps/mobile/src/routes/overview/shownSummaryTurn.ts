import { useCallback, useEffect, useRef } from 'react';
import { subscribeConversationVisibility } from '../../storage/conversationVisibilityEvents';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import type { currentOverviewHealthSummaryKey } from './useOverviewHealthSummarySelection';
import { shownReportPresence } from './shownReportPresence';
import { useShownReport } from './useShownReport';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';

type Candidate = {
  readonly id: string;
  readonly reference: unknown;
  readonly revision?: string;
};
type Asked = Readonly<{
  key: ReturnType<typeof currentOverviewHealthSummaryKey>;
  lease: unknown;
  candidate: Candidate | undefined;
}>;
/** A selection with the conversation and model admission it was made in. */
export type ShownSummaryTurn = Asked &
  Readonly<{ session: number; admission: number | undefined }>;

function selected(store: ConversationSessions, asked: Asked): ShownSummaryTurn {
  const { activeId, sessions } = store.getSnapshot();
  const row = sessions.find(value => value.id === activeId);
  return {
    ...asked,
    session: activeId,
    admission: row?.modelSelectionAdmissionRevision,
  };
}

/** After a source deletion that left the shown Summary in place, the
 * conversation refresh reselects it from restored history: the same turn and
 * Summary reference, now also naming the archived revision the in-memory
 * message did not carry. That is the same displayed Summary; anything else
 * (another turn, reference, revision, lease or admission) is not. */
export function sameShownSummaryTurn(
  shown: ShownSummaryTurn,
  asked: ShownSummaryTurn,
) {
  const a = shown.candidate;
  const b = asked.candidate;
  return (
    !!a &&
    !!b &&
    shown.session === asked.session &&
    shown.admission === asked.admission &&
    stableJson(shown.lease) === stableJson(asked.lease) &&
    a.id === b.id &&
    stableJson(a.reference) === stableJson(b.reference) &&
    (a.revision === undefined || a.revision === b.revision)
  );
}

/** The Summary card's tracked display: the presence of the shown Summary
 * run and the selection it was read with. */
export function useShownSummary(
  store: ConversationSessions,
  invalidate: () => void,
  shownTurn: { current: ShownSummaryTurn | undefined },
) {
  const { sourceDeleted, track, tracked, isTracking } =
    useShownReport(invalidate);
  /** Whether `asked` reselects the displayed Summary; otherwise forget it. */
  const keeps = useCallback(
    (asked: Asked, admitted: boolean) => {
      const kept = shownTurn.current;
      const keep =
        admitted &&
        isTracking() &&
        kept !== undefined &&
        sameShownSummaryTurn(kept, selected(store, asked));
      if (keep) shownTurn.current = selected(store, asked);
      else {
        track(undefined);
        shownTurn.current = undefined;
      }
      return keep;
    },
    [isTracking, shownTurn, store, track],
  );
  // The conversation that owns the last shown Summary, which can be an
  // earlier model's conversation: hiding it removes the Summary, and an undo
  // after that shows it again.
  const owner = useRef<string | undefined>(undefined);
  const leaseId = store.savedReportLease(store.getSnapshot().activeId)?.id;
  // Another conversation's visibility change leaves this Summary untouched.
  useEffect(
    () =>
      subscribeConversationVisibility(changed => {
        if (
          changed === undefined ||
          changed === leaseId ||
          changed === owner.current
        )
          invalidate();
      }),
    [invalidate, leaseId],
  );
  const showSaved = useCallback(
    (
      asked: Asked,
      summaryId: string | undefined,
      id: number,
      ownerSession?: string,
    ) => {
      owner.current = ownerSession;
      // A shown Summary is removed with its run, which storage triggers
      // delete with its cited or in-period records.
      const shown = shownReportPresence();
      shown.showSummary(summaryId);
      track(shown, id);
      shownTurn.current = selected(store, asked);
    },
    [shownTurn, store, track],
  );
  // Nothing shown: no deletion can remove it.
  const showEmpty = useCallback(
    (id: number) => track(shownReportPresence(), id),
    [track],
  );
  return { sourceDeleted, tracked, keeps, showSaved, showEmpty };
}
