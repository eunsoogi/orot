import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import { todayIdentity } from '../../aiFeatures/integration/dailyReportTodayIdentity';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { useRetainedRouteDataAccess } from '../../navigation/useRetainedRouteDataAccess';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import {
  canSelectConversationChoice,
  overviewChoiceOptions,
} from '../../ragConversation/selectConversationChoice';
import { startConversationReportTurn } from '../../ragConversation/startConversationReportTurn';
import { useConversationPresentationSnapshot } from '../../ragConversation/useConversationPresentationSnapshot';
import { OverviewRetainedDailyWidget } from './OverviewRetainedDailyWidget';
import { overviewWidgetBlocked } from './overviewWidgetBlocked';
import { useOverviewDailyEligibility } from './useOverviewDailyEligibility';
import {
  readOverviewDailyReport,
  type OverviewDailyReportState as State,
} from './readOverviewDailyReport';

type Service = Pick<
  AiFeatureServices,
  | 'dailyReport'
  | 'dailyReportSources'
  | 'overviewDailyEligibility'
  | 'sendRagMessage'
>;

export interface OverviewDailyReportOwner {
  readonly active: boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly actionsCurrent?: () => boolean;
  readonly store: ConversationSessions;
  readonly services: Service;
  readonly onOpenSource?: (source: EvidenceReference) => void;
}
function shownToday(shown: State, key: string) {
  return (
    shown.status === 'saved' &&
    shown.value.context.identity.key === key &&
    shown.presentationOwner?.() !== false
  );
}
export function useOverviewDailyReportArtifact(
  input: OverviewDailyReportOwner,
) {
  const { active, ownership, actionsCurrent, store, services, onOpenSource } =
    input;
  const { dailyReport, dailyReportSources } = services;
  const [read, setRead] = useState<State>({ status: 'loading' });
  const localRecords = useOverviewDailyEligibility(
    read,
    services.overviewDailyEligibility,
  );
  const [generation, refresh] = useReducer((value: number) => value + 1, 0);
  const displaying = useRef<AbortController | undefined>(undefined);
  const creating = useRef<Promise<unknown> | undefined>(undefined);
  const settled = useRef(false);
  const readFailed = useRef(false);
  const ownerCurrent = useRef<(() => boolean) | undefined>(undefined);
  const failedDate = useRef<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const abort = useCallback(() => {
    settled.current = false;
    ownerCurrent.current = undefined;
    displaying.current?.abort();
    displaying.current = undefined;
  }, []);
  const invalidate = useCallback(() => {
    abort();
    setRead({ status: 'loading' });
    refresh();
  }, [abort]);
  const access = useRetainedRouteDataAccess(
    active,
    ownership,
    invalidate,
    abort,
    () => settled.current && ownerCurrent.current?.() !== false,
    actionsCurrent,
  );
  const { accessVersion, canAccess, canPresent } = access;
  const ownerValid = () => ownerCurrent.current?.() !== false;
  const canPresentAction = () => access.canPresentAction() && ownerValid();
  const canAct = Object.assign(
    () => access.canActForCurrentRender() && ownerValid(),
    { presentationCurrent: canPresentAction },
  );
  const snapshot = useConversationPresentationSnapshot(store, canAccess);
  const session = snapshot.sessions.find(item => item.id === snapshot.activeId);
  const todayKey = todayIdentity()?.key;
  const selected = session?.messages
    .slice()
    .reverse()
    .find(
      item =>
        item.retainedTurnId &&
        !item.incomplete &&
        item.dailyReport?.identity.key === todayKey,
    )?.dailyReport;
  const selectedRevision =
    selected && JSON.stringify([selected.runId, selected.revision]);
  useEffect(() => {
    if (!canAccess()) return;
    const identity = todayIdentity();
    if (!identity || !dailyReport || !dailyReportSources) {
      setRead({ status: 'error' });
      return;
    }
    const controller = new AbortController();
    displaying.current = controller;
    const { signal } = controller;
    const current = () =>
      displaying.current === controller &&
      !signal.aborted &&
      canAccess() &&
      todayIdentity()?.key === identity.key;
    readFailed.current = false;
    setRead(shown =>
      shownToday(shown, identity.key) ? shown : { status: 'loading' },
    );
    const load = async () => {
      try {
        const next = await readOverviewDailyReport({
          identity,
          feature: dailyReport,
          signal,
          current,
        });
        if (!next || !current()) return;
        const owner = next.presentationOwner;
        const retired = owner?.() === false;
        const generationFailed =
          next.status === 'empty' && failedDate.current === identity.key;
        if (owner || next.status !== 'error') ownerCurrent.current = owner;
        settled.current = !retired && next.status !== 'error';
        const transientFailure = !retired && next.status === 'error';
        readFailed.current = transientFailure;
        setRead(shown => {
          if (transientFailure && shownToday(shown, identity.key)) return shown;
          if (retired) return { status: 'error' };
          return generationFailed
            ? { status: 'error', failure: 'generation' }
            : next;
        });
      } catch {
        readFailed.current = true;
        if (current())
          setRead(shown =>
            shownToday(shown, identity.key) ? shown : { status: 'error' },
          );
      }
    };
    load();
    return () => {
      if (displaying.current === controller) abort();
      else controller.abort();
    };
  }, [
    abort,
    accessVersion,
    canAccess,
    dailyReport,
    dailyReportSources,
    generation,
    selectedRevision,
    todayKey,
  ]);
  const canCreate =
    canPresentAction() &&
    Boolean(todayKey) &&
    Boolean(
      session &&
      canSelectConversationChoice(store, session, overviewChoiceOptions),
    );
  const start = () => {
    if (!canCreate || creating.current || !canAct()) return;
    const operation = startConversationReportTurn(
      store,
      canAct,
      services.sendRagMessage,
      undefined,
      'direct-user-tap',
      overviewChoiceOptions,
    );
    if (!operation) return;
    creating.current = operation;
    failedDate.current = undefined;
    const startedSession = session?.id;
    setBusy(true);
    const done = (rejected: boolean) => {
      if (creating.current !== operation) return;
      creating.current = undefined;
      const finished = store
        .getSnapshot()
        .sessions.find(item => item.id === startedSession);
      if (rejected || finished?.error) failedDate.current = todayKey;
      setBusy(false);
      if (canAccess()) {
        abort();
        refresh();
      }
    };
    operation.then(
      () => done(false),
      () => done(true),
    );
  };
  useEffect(
    () => () => {
      creating.current = undefined;
    },
    [],
  );
  const viewing = canAccess();
  if (!viewing && !(active && canPresent())) return undefined;
  const allowedBody =
    read.status === 'saved' && read.value.context.identity.key === todayKey;
  return (
    <OverviewRetainedDailyWidget
      read={
        read.presentationOwner?.() === false
          ? { status: 'loading' }
          : read.status === 'saved' && !allowedBody
            ? { status: 'error' }
            : read
      }
      busy={busy}
      disabled={!canCreate}
      blocked={
        canCreate ? undefined : overviewWidgetBlocked(store, session, canAct)
      }
      onCreate={start}
      dailyReportSources={dailyReportSources}
      hasEligibleLocalRecords={localRecords}
      onOpenSource={onOpenSource}
      canAct={canAct}
      invalidate={invalidate}
      onRetry={
        read.status === 'loading' ||
        (read.status === 'error' && readFailed.current)
          ? () => {
              if (canAct()) invalidate();
            }
          : undefined
      }
    />
  );
}
