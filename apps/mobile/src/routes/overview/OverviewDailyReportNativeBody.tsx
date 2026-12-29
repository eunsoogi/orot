import { OverviewReportRemoval } from './OverviewReportRemoval';
import type { AiFeatureFlowScreenProps } from '../../aiFeatures/integration/AiFeatureFlowScreenTypes';
import { useConversationSessions } from '../../ragConversation/ConversationSessionsContext';
import { useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  DailyReportSourceLinks,
  dailyReportSourceAvailability,
} from '../../aiFeatures/integration/DailyReportSourceLinks';
import { dailyReportOverviewDisplay } from '../../aiFeatures/integration/dailyReportDisplayCopy';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { todayIdentity } from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { useDailyReportScopeUpgrade } from '../../aiFeatures/integration/useDailyReportScopeUpgrade';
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
import { useSavedDailyAnalysisPress } from './useDailyAnalysisPress';
import { useOverviewDailyDetailActionStamp } from './useOverviewDailyDetailActionStamp';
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
    | 'dailyReportSources'
    | 'dailyReportScopeUpgrade'
    | 'overviewDailyEligibility'
    | 'sendRagMessage'
  >;
}) {
  // The shell already admitted this publication. Route and phase changes renew
  // action tickets, never the displayed body.
  const pending = useRef<AbortController | undefined>(undefined);
  const { active, actionStamp } = useOverviewDailyDetailActionStamp(
    lease,
    sessionId,
    sharedPublication,
    pending,
  );
  const [busy, setBusy] = useState(false);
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
  const { press, refused } = useSavedDailyAnalysisPress(
    saved && publication,
    actionStamp,
    services.overviewDailyEligibility,
    () => lease.current()?.value === saved && sessionCurrent(),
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
    const [epoch, afterRead] = [
      sharedPublication.epoch(),
      sharedPublication.readSequence(),
    ];
    const operation = startOwnedConversationReportTurn(
      store,
      canAct,
      services.sendRagMessage,
      undefined,
      'direct-user-tap',
      overviewChoiceOptions,
      update.previous.value,
    );
    if (!operation) return update.finish();
    const attempt = new AbortController();
    pending.current = attempt;
    setBusy(true);
    const finish = () => {
      if (pending.current !== attempt) return;
      pending.current = undefined;
      update.finish();
      setBusy(false);
    };
    const stillCurrent = () =>
      update.current() &&
      sharedPublication.epoch() === epoch &&
      AppState.currentState === 'active' &&
      isCurrent() &&
      sessionCurrent();
    readCompletedDailyUpdate({
      request: operation,
      store,
      sessionId,
      previous: publication,
      publication: sharedPublication,
      afterRead,
      epoch,
      signal: attempt.signal,
      current: stillCurrent,
      confirmProtection: () =>
        confirmProtection(attempt.signal, update.current),
    })
      .then(next => next && !attempt.signal.aborted && update.adopt(next))
      .then(finish, finish);
  };
  const latestRegenerateRef = useRef(regenerate);
  latestRegenerateRef.current = regenerate;
  const scopeUpgrade = useDailyReportScopeUpgrade(
    saved?.context.identity.key,
    true,
    services.dailyReportScopeUpgrade,
  );
  const { report } = dailyReportOverviewDisplay(saved ?? undefined);
  const subtitle = useDailyReportDetailSubtitle(saved?.report.generatedAt);
  const onRegenerate =
    busy || !saved
      ? undefined
      : () =>
          press(canAct, () => {
            // Invoke the latest render's regenerate so a renewed actionStamp
            // after AppState transitions is used when the sheet settles.
            scopeUpgrade.requestBeforeGenerate(
              saved.context.identity.key,
              () => {
                latestRegenerateRef.current();
              },
            );
          });
  const sourceLinks = saved ? (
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
      onOpen={source =>
        canAct() && lease.openCitation(() => onOpenSource(source))
      }
      onStale={lease.retire}
      testIDPrefix="overview-daily-report-source-detail"
      overview
    />
  ) : undefined;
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
            report={report}
            savedSources={saved.context.sourceSnapshot?.records}
            sourceTimeZone={saved.context.identity.timeZone}
            sources={sourceLinks}
            refused={refused}
            onRegenerate={onRegenerate}
          />
        </>
      ) : null}
      {scopeUpgrade.sheet}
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
