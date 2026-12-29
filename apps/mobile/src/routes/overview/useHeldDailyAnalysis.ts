import type { RefObject } from 'react';
import type { DailyRecordPresence } from '../../aiFeatures/integration/dailyReportOverviewEligibility';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { dailyOverviewDisplay } from './overviewDailyStatusMessage';
import {
  overviewCreateUndecided,
  possibilityCreateBlocked,
} from './possibilityCreateBlocked';
import type { OverviewDailyReportState } from './readOverviewDailyReport';
import type { useOverviewDailyAnalysis } from './useOverviewDailyAnalysis';
import { useHeldCreatePress } from './useHeldCreatePress';

/** The day's analysis pressed while the conversation is still starting. A
 * saved summary or missing records end the press like a known reason. */
export function useHeldDailyAnalysis(input: {
  readonly store: ConversationSessions;
  readonly session: ConversationSession | undefined;
  readonly todayKey: string | undefined;
  readonly read: OverviewDailyReportState;
  readonly localRecords: DailyRecordPresence | undefined;
  readonly create: ReturnType<typeof useOverviewDailyAnalysis>['create'];
  readonly failedDate: RefObject<string | undefined>;
  readonly presentable: boolean;
  readonly present: boolean;
  readonly ready: boolean;
  readonly settled: () => void;
}) {
  const { store, session, todayKey, read } = input;
  const { missing, regeneration } = dailyOverviewDisplay(
    read,
    input.localRecords,
  );
  const press = useHeldCreatePress({
    store,
    kind: 'daily-report',
    subject: todayKey,
    present: input.present,
    ready: input.ready && read.status !== 'loading',
    blocked:
      Boolean(missing) ||
      read.status === 'saved' ||
      // No reason while the action can run, as for its look.
      (!input.ready && Boolean(possibilityCreateBlocked(store, session))),
    start: () => input.create(regeneration),
    fail: () => {
      input.failedDate.current = todayKey;
      input.settled();
    },
  });
  return {
    ...press,
    undecided:
      input.presentable &&
      Boolean(todayKey) &&
      overviewCreateUndecided(store, session),
  };
}
