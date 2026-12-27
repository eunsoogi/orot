import { OverviewReportRemoval } from './OverviewReportRemoval';
import type { AiFeatureFlowScreenProps } from '../../aiFeatures/integration/AiFeatureFlowScreenTypes';
import { useConversationSessions } from '../../ragConversation/ConversationSessionsContext';
import { useLayoutEffect, useReducer, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import {
  DailyReportSourceLinks,
  dailyReportSourceAvailability,
} from '../../aiFeatures/integration/DailyReportSourceLinks';
import { dailyReportPresentation } from '../../aiFeatures/integration/conversationDailyReportText';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { todayIdentity } from '../../aiFeatures/integration/dailyReportTodayIdentity';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { overviewChoiceOptions } from '../../ragConversation/selectConversationChoice';
import { startOwnedConversationReportTurn } from '../../ragConversation/startConversationReportTurn';
import type { ConfirmDailyReportScene } from './dailyReportSceneAdmission';
import {
  OverviewDailyReportContent,
  useDailyReportDetailSubtitle,
} from './OverviewDailyReportDetail';
import { OverviewReportDetail } from './OverviewReportNavigation';
import { readCompletedDailyUpdate } from './readCompletedDailyUpdate';
import { useDailyAnalysisPress } from './useDailyAnalysisPress';
import { savedSummaryKey } from './readOverviewDailyReport';
import type { OverviewDailyPublication } from './overviewDailyPublication';

export function OverviewDailyReportNativeBody({
  lease,
  confirmProtection,
  sharedPublication,
  store,
  sessionId,
  sessionCurrent,
  isCurrent,
  onOpenSource,
  services,
}: {
  readonly lease: NonNullable<AiFeatureFlowScreenProps['dailyDetail']>['lease'];
  /** Bound to the positive native generation before the root's owned push. */
  readonly confirmProtection: ConfirmDailyReportScene;
  readonly store: ConversationSessions;
  readonly sessionId: number;
  readonly sessionCurrent: () => boolean;
  readonly sharedPublication: OverviewDailyPublication;
  readonly isCurrent: () => boolean;
  readonly onOpenSource: NonNullable<
    AiFeatureFlowScreenProps['pushDailySource']
  >;
  readonly services: Pick<
    AiFeatureServices,
    'dailyReportSources' | 'overviewDailyEligibility' | 'sendRagMessage'
  >;
}) {
  // The shell already admitted this publication. Route and phase changes renew
  // action tickets, never the displayed body.
  const active = useRef<AbortController | undefined>(undefined);
  const [actionStamp, setActionStamp] = useState<AbortController>();
  const pending = useRef<AbortController | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    let suspended = false;
    const parkActions = () => {
      pending.current?.abort();
      active.current?.abort();
      active.current = undefined;
      setActionStamp(undefined);
    };
    const wake = () => {
      parkActions();
      if (suspended || AppState.currentState !== 'active' || !lease.current()) {
        refresh();
        return;
      }
      const attempt = new AbortController();
      active.current = attempt;
      setActionStamp(attempt);
    };
    const removed = lease.subscribe(wake);
    const stopScene = sharedPublication.subscribeScene(phase => {
      suspended = phase === 'suspended';
      wake();
    });
    const epoch = sharedPublication.epoch();
    const publicationChanged = sharedPublication.subscribe(() => {
      if (sharedPublication.epoch() !== epoch) lease.retire();
      refresh();
    });
    const phase = subscribeToAppStateChanges(wake);
    wake();
    return () => {
      active.current?.abort();
      pending.current?.abort();
      active.current = undefined;
      removed();
      publicationChanged();
      stopScene();
      phase.remove();
    };
  }, [lease, sessionId, sharedPublication]);
  const publication = lease.current();
  const value = publication?.value;
  const saved =
    value?.context.identity.key === todayIdentity()?.key ? value : undefined;
  const currentAction = lease.captureActions();
  const canAct = () =>
    Boolean(saved && actionStamp && active.current === actionStamp) &&
    AppState.currentState === 'active' &&
    isCurrent() &&
    sessionCurrent() &&
    currentAction() &&
    store.getSnapshot().activeId === sessionId &&
    saved?.context.identity.key === todayIdentity()?.key;
  const confirmAction = async () =>
    !!actionStamp &&
    canAct() &&
    (await confirmProtection(actionStamp.signal, canAct).catch(() => false)) &&
    canAct();
  const { overviewDailyEligibility: check } = services;
  const { press, refused } = useDailyAnalysisPress(
    () =>
      saved && actionStamp
        ? check?.(saved.context.identity, actionStamp.signal)
        : undefined,
    savedSummaryKey(saved && publication),
  );
  const regenerate = async () => {
    if (
      !publication ||
      pending.current ||
      !(await confirmAction()) ||
      pending.current ||
      !canAct()
    )
      return;
    const update = lease.beginUpdate();
    if (!update) return;
    const epoch = sharedPublication.epoch();
    const afterRead = sharedPublication.readSequence();
    const operation = startOwnedConversationReportTurn(
      store,
      canAct,
      services.sendRagMessage,
      undefined,
      'direct-user-tap',
      overviewChoiceOptions,
      update.previous.value,
    );
    if (!operation) {
      update.finish();
      return;
    }
    const attempt = new AbortController();
    pending.current = attempt;
    setBusy(true);
    const finish = () => {
      if (pending.current !== attempt) return;
      pending.current = undefined;
      update.finish();
      setBusy(false);
    };
    readCompletedDailyUpdate({
      request: operation,
      store,
      sessionId,
      previous: publication,
      publication: sharedPublication,
      afterRead,
      epoch,
      signal: attempt.signal,
      current: () =>
        update.current() &&
        sharedPublication.epoch() === epoch &&
        AppState.currentState === 'active' &&
        isCurrent() &&
        sessionCurrent(),
      confirmProtection: () =>
        confirmProtection(attempt.signal, update.current),
    })
      .then(next => {
        if (next && !attempt.signal.aborted) update.adopt(next);
      })
      .then(finish, finish);
  };
  const report = saved && dailyReportPresentation(saved);
  const subtitle = useDailyReportDetailSubtitle(saved?.report.generatedAt);
  return (
    <OverviewReportDetail
      kind="daily-summary"
      subtitle={saved ? subtitle : undefined}
      interactive={currentAction()}
    >
      {saved && report ? (
        <>
          <OverviewReportRemoval
            body={saved.report}
            current={canAct}
            presented={currentAction}
          />
          <OverviewDailyReportContent
            report={{ ...report, introduction: undefined }}
            savedSources={saved.context.sourceSnapshot?.records}
            sourceTimeZone={saved.context.identity.timeZone}
            sources={
              <DailyReportSourceLinks
                sourceAvailable={dailyReportSourceAvailability(saved.report)}
                identity={saved.context.identity}
                runId={saved.runId}
                revision={saved.revision}
                resolve={services.dailyReportSources}
                allowAction={canAct}
                confirmAction={confirmAction}
                allowPresentation={currentAction}
                controlsDisabled={busy}
                onOpen={source => {
                  if (canAct()) lease.openCitation(() => onOpenSource(source));
                }}
                onStale={lease.retire}
                testIDPrefix="overview-daily-report-source-detail"
                overview
              />
            }
            refused={refused}
            onRegenerate={busy ? undefined : () => press(canAct, regenerate)}
          />
        </>
      ) : null}
    </OverviewReportDetail>
  );
}

export function DailyReportRoute({
  dailyDetail,
  pushDailySource,
  isEntryCurrent,
  services,
}: AiFeatureFlowScreenProps) {
  const store = useConversationSessions();
  return dailyDetail && pushDailySource && isEntryCurrent ? (
    <OverviewDailyReportNativeBody
      {...dailyDetail}
      sharedPublication={dailyDetail.publication}
      store={store}
      isCurrent={isEntryCurrent}
      onOpenSource={pushDailySource}
      services={services}
    />
  ) : null;
}
