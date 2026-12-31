import { useEffect, useReducer, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { todayIdentity } from '../../aiFeatures/integration/dailyReportTodayIdentity';
import type { RetainedRouteActionAuthority } from '../../navigation/navigationRouteContracts';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { overviewChoiceOptions } from '../../ragConversation/selectConversationChoice';
import {
  dailyRegenerationAdmission,
  type DailyRegenerationPress,
} from './dailyRegenerationAdmission';
import {
  savedSummaryKey,
  type OverviewDailyReportState,
} from './readOverviewDailyReport';
import { startConversationReportTurn } from '../../ragConversation/startConversationReportTurn';
import {
  useDailyAnalysisPress,
  type DailyRefusalRead,
} from './useDailyAnalysisPress';

type TurnInput = Parameters<typeof startConversationReportTurn>;
type Regeneration = TurnInput[6];

type AcceptedPress = {
  readonly day: string;
  readonly sessionId: number;
  readonly selection: number;
  readonly modelRevision: number | undefined;
  readonly saved: string | undefined;
  readonly owner: (() => boolean) | undefined;
  readonly regenerate: Regeneration;
  readonly savedAction: boolean;
  readonly closeDetail: () => void;
  attempt?: () => boolean;
};

// Like the conversation's already-started turn, the accepted Daily action
// belongs to that conversation, not the particular mounted card. The current
// screen must still admit every read attempt and the eventual dispatch.
const accepted = new WeakMap<ConversationSessions, AcceptedPress>();

/** The one owner of an analysis started from the Daily card. A press starts at
 * most one for its own day; leaving the screen only retires its read attempt. */
export function useOverviewDailyAnalysis(input: {
  store: ConversationSessions;
  session:
    | { readonly id: number; readonly modelSelectionAdmissionRevision?: number }
    | undefined;
  send: TurnInput[2];
  todayKey: string | undefined;
  canCreate: boolean;
  canAct: RetainedRouteActionAuthority;
  ask: Parameters<typeof useDailyAnalysisPress>[0];
  read: OverviewDailyReportState;
  refusalRead?: DailyRefusalRead;
  /** The card itself tells why a day without records cannot be analyzed. */
  explained: boolean;
  failedDate: RefObject<string | undefined>;
  refresh: () => void;
  settled: () => void;
}) {
  const { store, session, todayKey, canAct, failedDate, refresh } = input;
  const saved = savedSummaryKey(input.read);
  const { press, refused } = useDailyAnalysisPress(
    input.ask,
    saved,
    input.refusalRead,
  );
  const creating = useRef<Promise<unknown> | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [, repaint] = useReducer((value: number) => value + 1, 0);
  const mounted = useRef(true);
  // Past midnight the card can still show the day before, and the records of
  // the new day are unchecked. The press moves the card on instead.
  const dayPassed = () => todayIdentity()?.key !== todayKey;
  const start = (regenerate: Regeneration, closeDetail: () => void) => {
    if (dayPassed()) {
      refresh();
      return;
    }
    const operation = startConversationReportTurn(
      store,
      canAct,
      input.send,
      undefined,
      'direct-user-tap',
      overviewChoiceOptions,
      regenerate,
    );
    if (!operation) return;
    closeDetail();
    creating.current = operation;
    failedDate.current = undefined;
    setBusy(true);
    const done = (rejected: boolean) => {
      if (creating.current !== operation) return;
      creating.current = undefined;
      const finished = store
        .getSnapshot()
        .sessions.find(item => item.id === session?.id);
      if (rejected || finished?.error) failedDate.current = todayKey;
      setBusy(false);
      input.settled();
    };
    operation.then(
      () => done(false),
      () => done(true),
    );
  };
  const own = (request: AcceptedPress) => {
    const snapshot = store.getSnapshot();
    const current = snapshot.sessions.find(
      item => item.id === snapshot.activeId,
    );
    return (
      request.owner?.() !== false &&
      current?.id === request.sessionId &&
      store.selectionEpoch(request.sessionId) === request.selection &&
      current.modelSelectionAdmissionRevision === request.modelRevision
    );
  };
  const admitted = (request: AcceptedPress) => {
    if (!request.savedAction) return true;
    const snapshot = store.getSnapshot();
    return (
      dailyRegenerationAdmission(
        store,
        snapshot.sessions.find(item => item.id === snapshot.activeId),
      )?.() === true
    );
  };
  const advance = () => {
    const request = accepted.get(store);
    if (!request) return;
    if (
      !own(request) ||
      todayIdentity()?.key !== request.day ||
      (input.read.status !== 'loading' && saved !== request.saved)
    ) {
      accepted.delete(store);
      if (dayPassed()) refresh();
      return;
    }
    if (
      !mounted.current ||
      !canAct() ||
      !input.canCreate ||
      input.read.status === 'loading' ||
      todayKey !== request.day ||
      request.attempt?.()
    )
      return;
    // Saved detail regeneration has always required positive admission,
    // unlike ordinary retryable creation. Rebind that same proof after return.
    if (!admitted(request)) {
      accepted.delete(store);
      return;
    }
    const live = () =>
      mounted.current &&
      accepted.get(store) === request &&
      request.attempt === live &&
      canAct() &&
      own(request) &&
      admitted(request);
    request.attempt = live;
    const dropped = () => {
      if (request.attempt !== live) return;
      request.attempt = undefined;
      if (mounted.current) repaint();
    };
    press(
      live,
      () => {
        if (!live()) return dropped();
        // The read has actually answered this admitted action. Dispatch
        // through the fresh screen and keep the original regeneration target.
        accepted.delete(store);
        start(request.regenerate, request.closeDetail);
      },
      () => {
        if (!live()) return dropped();
        accepted.delete(store);
        request.closeDetail();
        if (input.explained && !dayPassed()) return;
        failedDate.current = undefined;
        refresh();
      },
      dropped,
    );
  };
  const create = (
    regenerate?: Regeneration,
    action?: DailyRegenerationPress,
  ) => {
    if (
      !input.canCreate ||
      creating.current ||
      !canAct() ||
      action?.current() === false ||
      !session ||
      !todayKey
    )
      return;
    if (dayPassed()) return refresh();
    const prior = accepted.get(store);
    if (prior && own(prior) && prior.day === todayKey && prior.saved === saved)
      return;
    const selection = store.selectionEpoch(session.id);
    if (selection === undefined) return;
    accepted.set(store, {
      day: todayKey,
      sessionId: session.id,
      selection,
      modelRevision: session.modelSelectionAdmissionRevision,
      saved,
      owner: input.read.presentationOwner,
      regenerate,
      savedAction: Boolean(action),
      // A modal can close on settlement only while its own mount survives;
      // its old action callback never authorizes a new dispatch.
      closeDetail: () => {
        if (mounted.current) action?.settled();
      },
    });
    advance();
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      creating.current = undefined;
    };
  }, []);
  // A return can resume only an explicit press already captured above.
  useEffect(advance);
  return { busy, create, refused };
}
