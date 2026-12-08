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
import {
  readOverviewDailyReport,
  type OverviewDailyReportState as State,
} from './readOverviewDailyReport';

type Service = Pick<
  AiFeatureServices,
  'dailyReport' | 'dailyReportSources' | 'sendRagMessage'
>;

export interface OverviewDailyReportOwner {
  /** A mounted read owner may outlive sibling-tab focus; actions may not. */
  readonly active: boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly actionsCurrent?: () => boolean;
  readonly store: ConversationSessions;
  readonly services: Service;
  readonly onOpenSource?: (source: EvidenceReference) => void;
}

/** Uses the same saved Daily Report and explicit conversation action as the
 * conversation shortcut. The local controller can revoke display, not generation. */
export function useOverviewDailyReportArtifact(
  input: OverviewDailyReportOwner,
) {
  const { active, ownership, actionsCurrent, store, services, onOpenSource } =
    input;
  const { dailyReport, dailyReportSources } = services;
  const [read, setRead] = useState<State>({ status: 'loading' });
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
  const {
    accessVersion,
    canAccess,
    canAct: canUseRoute,
    canPresent,
  } = useRetainedRouteDataAccess(
    active,
    ownership,
    invalidate,
    abort,
    () => settled.current && ownerCurrent.current?.() !== false,
    actionsCurrent,
  );
  const canAct = () => canUseRoute() && ownerCurrent.current?.() !== false;
  const snapshot = useConversationPresentationSnapshot(store, canAccess);
  const session = snapshot.sessions.find(item => item.id === snapshot.activeId);
  const todayKey = todayIdentity()?.key;
  // Only a settled report revision may wake another SQL/source read.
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
    // A re-read of today's shown body keeps it until its own result settles.
    // `invalidate` clears first, so a withdrawn body is never kept, and a
    // retired presentation owner still renders as loading.
    setRead(shown =>
      shown.status === 'saved' &&
      shown.value.context.identity.key === identity.key
        ? shown
        : { status: 'loading' },
    );
    const load = async () => {
      try {
        if (!current()) return;
        const next = await readOverviewDailyReport({
          identity,
          feature: dailyReport,
          signal,
          current,
        });
        if (!next || !current()) return;
        const owner = next.presentationOwner;
        const failed =
          (next.status === 'empty' && failedDate.current === identity.key) ||
          owner?.() === false;
        ownerCurrent.current = owner;
        settled.current = !failed && next.status !== 'error';
        // #3150: only a failed read can be read again; a failed create or a
        // retired owner is not cleared by reading again.
        readFailed.current = !failed && next.status === 'error';
        setRead(failed ? { status: 'error' } : next);
      } catch {
        readFailed.current = true;
        if (current()) setRead({ status: 'error' });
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
    canAct() &&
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
      // Read the result again without blanking today's shown report: the read
      // keeps it until its own result replaces or removes it (#3172).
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
      blocked={canCreate ? undefined : overviewWidgetBlocked(store, session)}
      onCreate={start}
      dailyReportSources={dailyReportSources}
      onOpenSource={
        onOpenSource &&
        (source => {
          if (canAct()) onOpenSource(source);
        })
      }
      canAct={canAct}
      invalidate={invalidate}
      // Offered once a read fails or outlives the shared time-out (#3261).
      onRetry={
        read.status === 'loading' ||
        (read.status === 'error' && readFailed.current)
          ? invalidate
          : undefined
      }
    />
  );
}
