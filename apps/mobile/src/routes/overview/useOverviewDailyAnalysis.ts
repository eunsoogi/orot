import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import { todayIdentity } from '../../aiFeatures/integration/dailyReportTodayIdentity';
import type { RetainedRouteActionAuthority } from '../../navigation/navigationRouteContracts';
import {
  acceptedDailyPress,
  dailyTurnAdmitted,
  ownsDailyPress,
  admitsDailyPress,
  type AcceptedPress,
  type DailyPressDispatch,
} from './acceptedDailyPress';
import type {
  ConversationSessions,
  ConversationSession,
} from '../../ragConversation/conversationSessions';
import { overviewChoiceOptions } from '../../ragConversation/selectConversationChoice';
import { type DailyRegenerationPress } from './dailyRegenerationAdmission';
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

/** The one owner of an analysis started from the Daily card. A press starts at
 * most one for its own day; leaving the screen only retires its read attempt. */
export function useOverviewDailyAnalysis(input: {
  store: ConversationSessions;
  session:
    | Pick<
        ConversationSession,
        'id' | 'modelSelectionAdmissionRevision' | 'modelSelectionFailed'
      >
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
  dispatch?: (
    regenerate: Regeneration,
    current: () => boolean,
    admitted: () => void,
  ) => DailyPressDispatch | Promise<DailyPressDispatch>;
}) {
  const { store, session, todayKey, canAct, failedDate, refresh } = input;
  const saved = savedSummaryKey(input.read);
  const acceptedPress = acceptedDailyPress(store);
  useSyncExternalStore(acceptedPress.subscribe, acceptedPress.snapshot);
  const { press, refused } = useDailyAnalysisPress(
    input.ask,
    saved,
    input.refusalRead,
    acceptedPress.refusal,
  );
  const creating = useRef<Promise<unknown> | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  // Past midnight the card can still show the day before, and the records of
  // the new day are unchecked. The press moves the card on instead.
  const dayPassed = () => todayIdentity()?.key !== todayKey;
  const start = (
    regenerate: Regeneration,
    admitted: () => void,
  ): DailyPressDispatch | Promise<DailyPressDispatch> => {
    if (dayPassed()) {
      refresh();
      return 'terminal';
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
    if (!operation || !session || !dailyTurnAdmitted(store, session.id))
      return 'terminal';
    admitted();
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
    return operation.then(
      () => {
        done(false);
        return 'terminal' as const;
      },
      () => {
        done(true);
        return 'terminal' as const;
      },
    );
  };
  const own = (request: AcceptedPress) => ownsDailyPress(store, request);
  const admitted = (request: AcceptedPress) => admitsDailyPress(store, request);
  const advance = () => {
    const request = acceptedPress.read();
    if (!request) return;
    if (
      !own(request) ||
      todayIdentity()?.key !== request.day ||
      (canAct() && input.read.status !== 'loading' && saved !== request.saved)
    ) {
      acceptedPress.write(undefined);
      if (dayPassed()) refresh();
      return;
    }
    if (
      !mounted.current ||
      !canAct() ||
      !input.canCreate ||
      input.read.status === 'loading' ||
      todayKey !== request.day ||
      request.dispatching ||
      request.attempt?.()
    )
      return;
    if (!admitted(request)) return;
    const current = () =>
      mounted.current &&
      acceptedPress.read() === request &&
      canAct() &&
      own(request);
    if (request.eligible && !request.eligible()) request.eligible = undefined;
    if (request.eligible) {
      request.dispatching = true;
      const ready = () =>
        current() && admitted(request) && request.eligible?.() === true;
      const settleDispatch = (result: DailyPressDispatch) => {
        request.dispatching = false;
        if (acceptedPress.read() !== request) return;
        if (result === 'interrupted') acceptedPress.changed();
        else acceptedPress.write(undefined);
      };
      const operation = input.dispatch
        ? input.dispatch(request.regenerate, ready, request.closeDetail)
        : ready()
          ? start(request.regenerate, request.closeDetail)
          : 'interrupted';
      if (operation instanceof Promise)
        operation.then(settleDispatch, () =>
          settleDispatch(current() ? 'terminal' : 'interrupted'),
        );
      else settleDispatch(operation);
      return;
    }
    const live = () => current() && request.attempt === live;
    request.attempt = live;
    const dropped = () => {
      if (request.attempt !== live) return;
      request.attempt = undefined;
      if (acceptedPress.read() === request) acceptedPress.changed();
    };
    press(
      live,
      readCurrent => {
        if (!live()) return dropped();
        request.attempt = undefined;
        request.eligible = () => current() && readCurrent();
        acceptedPress.changed();
      },
      () => {
        if (!live()) return dropped();
        acceptedPress.write(undefined);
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
    const prior = acceptedPress.read();
    if (prior && own(prior) && prior.day === todayKey && prior.saved === saved)
      return;
    const selection = store.selectionEpoch(session.id);
    if (selection === undefined) return;
    acceptedPress.write({
      day: todayKey,
      sessionId: session.id,
      selection,
      modelRevision: session.modelSelectionAdmissionRevision,
      saved,
      owner: input.read.presentationOwner,
      regenerate,
      savedAction: Boolean(action),
      retryFailedModel: !action && Boolean(session.modelSelectionFailed),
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
