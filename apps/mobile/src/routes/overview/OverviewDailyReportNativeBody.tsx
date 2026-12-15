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
    'dailyReportSources' | 'sendRagMessage'
  >;
}) {
  const [admitted, setAdmitted] = useState<{
    readonly lease: typeof lease;
    readonly proof: typeof confirmProtection;
    readonly sessionId: number;
  }>();
  const active = useRef<AbortController | undefined>(undefined);
  const [actionStamp, setActionStamp] = useState<object>();
  const pending = useRef<AbortController | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    let current = true;
    const parkActions = () => {
      pending.current?.abort();
      active.current?.abort();
      active.current = undefined;
      setActionStamp(undefined);
    };
    const revoke = () => {
      parkActions();
      setAdmitted(undefined);
      lease.retire();
    };
    const wake = async () => {
      parkActions();
      if (AppState.currentState !== 'active' || !lease.current()) return;
      const attempt = new AbortController();
      active.current = attempt;
      try {
        const confirmed = await confirmProtection(
          attempt.signal,
          () => current && active.current === attempt,
        );
        if (
          !current ||
          active.current !== attempt ||
          AppState.currentState !== 'active'
        )
          return;
        if (!confirmed || !lease.current()) revoke();
        else {
          setAdmitted({ lease, proof: confirmProtection, sessionId });
          setActionStamp(attempt);
        }
      } catch {
        if (current && active.current === attempt) revoke();
      }
    };
    const removed = lease.subscribe(wake);
    const stopScene = sharedPublication.subscribeScene(phase => {
      if (phase === 'suspended') parkActions();
      else wake();
    });
    const epoch = sharedPublication.epoch();
    const publicationChanged = sharedPublication.subscribe(() => {
      if (sharedPublication.epoch() !== epoch) revoke();
      else refresh();
    });
    const phase = subscribeToAppStateChanges(wake);
    wake();
    return () => {
      current = false;
      pending.current?.abort();
      active.current = undefined;
      removed();
      publicationChanged();
      stopScene();
      phase.remove();
    };
  }, [confirmProtection, lease, sessionId, sharedPublication]);
  const renderAdmitted =
    admitted?.lease === lease &&
    admitted.proof === confirmProtection &&
    admitted.sessionId === sessionId;
  const publication = renderAdmitted ? lease.current() : undefined;
  const candidate = publication?.value;
  const saved =
    candidate?.context.identity.key === todayIdentity()?.key
      ? candidate
      : undefined;
  const currentAction = lease.captureActions();
  const canAct = () =>
    Boolean(saved && actionStamp && active.current === actionStamp) &&
    AppState.currentState === 'active' &&
    isCurrent() &&
    sessionCurrent() &&
    currentAction() &&
    store.getSnapshot().activeId === sessionId &&
    saved?.context.identity.key === todayIdentity()?.key;
  const regenerate = () => {
    if (!canAct() || pending.current || !publication) return;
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
          <OverviewReportRemoval body={saved.report} current={canAct} />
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
            onRegenerate={busy ? undefined : regenerate}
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
