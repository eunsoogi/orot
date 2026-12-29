import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { DailyReportScopeUpgradeServices } from '../../agent/execution/dailyReportScopeUpgrade';
import { todayIdentity } from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { useDailyReportScopeUpgrade } from '../../aiFeatures/integration/useDailyReportScopeUpgrade';
import type { RetainedRouteActionAuthority } from '../../navigation/navigationRouteContracts';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { overviewChoiceOptions } from '../../ragConversation/selectConversationChoice';
import { startConversationReportTurn } from '../../ragConversation/startConversationReportTurn';
import {
  useDailyAnalysisPress,
  type DailyRefusalRead,
} from './useDailyAnalysisPress';

type TurnInput = Parameters<typeof startConversationReportTurn>;
type Regeneration = TurnInput[6];

/** The one owner of an analysis started from the Daily card. A press starts at
 * most one, only for the day it was made on, and only while its screen stays. */
export function useOverviewDailyAnalysis(input: {
  store: ConversationSessions;
  session: { readonly id: number } | undefined;
  send: TurnInput[2];
  todayKey: string | undefined;
  canCreate: boolean;
  canAct: RetainedRouteActionAuthority;
  ask: Parameters<typeof useDailyAnalysisPress>[0];
  /** The saved summary the card shows, by run and revision. */
  saved: string | undefined;
  refusalRead?: DailyRefusalRead;
  /** The card itself tells why a day without records cannot be analyzed. */
  explained: boolean;
  failedDate: RefObject<string | undefined>;
  refresh: () => void;
  settled: () => void;
  scopeUpgradeServices?: DailyReportScopeUpgradeServices;
}) {
  const { store, session, todayKey, canAct, failedDate, refresh } = input;
  const { press, refused } = useDailyAnalysisPress(
    input.ask,
    input.saved,
    input.refusalRead,
  );
  const scopeUpgrade = useDailyReportScopeUpgrade(
    todayKey,
    true,
    input.scopeUpgradeServices,
  );
  const creating = useRef<Promise<unknown> | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  // Past midnight the card can still show the day before, and the records of
  // the new day are unchecked. The press moves the card on instead.
  const dayPassed = () => todayIdentity()?.key !== todayKey;
  const start = (regenerate?: Regeneration) => {
    if (dayPassed()) return refresh();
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
  const latestProceedRef = useRef<(regenerate?: Regeneration) => void>(
    () => {},
  );
  latestProceedRef.current = (regenerate?: Regeneration) => {
    if (
      !input.canCreate ||
      creating.current ||
      !canAct() ||
      store.getSnapshot().activeId !== session?.id
    )
      return;
    start(regenerate);
  };
  const create = (regenerate?: Regeneration) => {
    if (!input.canCreate || creating.current || !canAct()) return;
    if (dayPassed()) return refresh();
    const stillOwned = () =>
      canAct() && store.getSnapshot().activeId === session?.id;
    press(
      stillOwned,
      () => {
        // Read the latest render's canAct/start so returning from AppState
        // transitions while the sheet stayed open still starts the report.
        const proceed = () => latestProceedRef.current(regenerate);
        if (todayKey) {
          scopeUpgrade.requestBeforeGenerate(todayKey, proceed);
        } else {
          proceed();
        }
      },
      () => {
        if (input.explained && !dayPassed()) return;
        // Read the day again without the failure of an earlier analysis.
        failedDate.current = undefined;
        refresh();
      },
    );
  };
  useEffect(
    () => () => {
      creating.current = undefined;
    },
    [],
  );
  return { busy, create, refused, scopeUpgradeSheet: scopeUpgrade.sheet };
}
