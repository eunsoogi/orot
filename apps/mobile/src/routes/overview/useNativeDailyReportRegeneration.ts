import type { AiFeatureFlowScreenProps } from '../../aiFeatures/integration/AiFeatureFlowScreenTypes';
import { useConversationPresentationSnapshot } from '../../ragConversation/useConversationPresentationSnapshot';
import { dailyRegenerationAdmission } from './dailyRegenerationAdmission';
import { useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { todayIdentity } from '../../aiFeatures/integration/dailyReportTodayIdentity';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { overviewChoiceOptions } from '../../ragConversation/selectConversationChoice';
import { startOwnedConversationReportTurn } from '../../ragConversation/startConversationReportTurn';
import type { ConfirmDailyReportScene } from './dailyReportSceneAdmission';
import { readCompletedDailyUpdate } from './readCompletedDailyUpdate';
import { dailyRefusalRead } from './useDailyAnalysisPress';
import { useOverviewDailyAnalysis } from './useOverviewDailyAnalysis';
import {
  dailyTurnAdmitted,
  type DailyPressDispatch,
} from './acceptedDailyPress';
import { useOverviewDailyDetailActionStamp } from './useOverviewDailyDetailActionStamp';
import type { OverviewDailyPublication } from './overviewDailyPublication';

export type NativeDailyReportProps = {
  readonly lease: NonNullable<AiFeatureFlowScreenProps['dailyDetail']>['lease'];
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
};
export function useNativeDailyReportRegeneration({
  lease,
  confirmProtection,
  sharedPublication,
  store,
  sessionId,
  sessionCurrent,
  isCurrent,
  services,
}: NativeDailyReportProps) {
  const pending = useRef<AbortController | undefined>(undefined);
  const { active, actionStamp } = useOverviewDailyDetailActionStamp(
    lease,
    sessionId,
    sharedPublication,
    pending,
  );
  const [busy, setBusy] = useState(false);
  const snapshot = useConversationPresentationSnapshot(store, isCurrent);
  const admission = dailyRegenerationAdmission(
    store,
    snapshot.sessions.find(
      item => item.id === sessionId && item.id === snapshot.activeId,
    ),
  );
  const publication = lease.current();
  const saved =
    publication?.value.context.identity.key === todayIdentity()?.key
      ? publication?.value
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
  const canRegenerate = () => canAct() && admission?.() === true;
  const confirmAction = async () =>
    !!actionStamp &&
    canAct() &&
    (await confirmProtection(actionStamp.signal, canAct).catch(() => false)) &&
    canAct();
  const regenerate = async (
    target: Parameters<typeof startOwnedConversationReportTurn>[6],
    current: () => boolean,
    admitted: () => void,
  ): Promise<DailyPressDispatch> => {
    if (!current()) return 'interrupted';
    if (
      !publication ||
      target?.runId !== publication.value.runId ||
      target.revision !== publication.value.revision ||
      pending.current
    )
      return 'terminal';
    const confirmationEpoch = sharedPublication.epoch();
    const confirmed = await confirmAction();
    // A retired native publication is a real denial, not a reusable grant.
    if (isCurrent() && sharedPublication.epoch() !== confirmationEpoch)
      return 'terminal';
    // A denial returned to the exact live native action is terminal even
    // when that action's eligibility proof changed while it was checking.
    if (!confirmed && canAct()) return 'terminal';
    if (!current() || !canRegenerate()) return 'interrupted';
    if (!confirmed || pending.current) return 'terminal';
    const update = lease.beginUpdate();
    if (!update) return 'terminal';
    const [epoch, afterRead] = [
      sharedPublication.epoch(),
      sharedPublication.readSequence(),
    ];
    const operation = startOwnedConversationReportTurn(
      store,
      canRegenerate,
      services.sendRagMessage,
      undefined,
      'direct-user-tap',
      overviewChoiceOptions,
      update.previous.value,
    );
    if (!operation || !dailyTurnAdmitted(store, sessionId)) {
      update.finish();
      return 'terminal';
    }
    admitted();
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
    await operation.completion;
    return 'terminal';
  };
  const failedDate = useRef<string | undefined>(undefined);
  const { create, refused } = useOverviewDailyAnalysis({
    store,
    session: snapshot.sessions.find(item => item.id === sessionId),
    send: services.sendRagMessage,
    todayKey: saved?.context.identity.key,
    canCreate: canRegenerate(),
    canAct,
    ask: () =>
      saved && actionStamp
        ? services.overviewDailyEligibility?.(
            saved.context.identity,
            actionStamp.signal,
          )
        : undefined,
    read: publication ?? { status: 'loading' },
    refusalRead: dailyRefusalRead(
      publication,
      services.overviewDailyEligibility,
      canAct,
    ),
    explained: true,
    failedDate,
    refresh: () => {},
    settled: () => {},
    dispatch: regenerate,
  });
  const onRegenerate =
    busy || !saved || !admission
      ? undefined
      : () => {
          if (canRegenerate())
            create(saved, { current: canRegenerate, settled: () => {} });
        };
  return {
    busy,
    saved,
    canAct,
    confirmAction,
    currentAction,
    onRegenerate,
    refused,
  };
}
