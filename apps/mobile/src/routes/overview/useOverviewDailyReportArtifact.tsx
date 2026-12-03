import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import { todayIdentity } from '../../aiFeatures/integration/dailyReportTodayIdentity';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import {
  confirmRetainedNativeForeground,
  useRetainedNativeUnlock,
} from '../../navigation/confirmRetainedNativeForeground';
import { useRetainedRouteDataAccess } from '../../navigation/useRetainedRouteDataAccess';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { canSelectConversationChoice } from '../../ragConversation/selectConversationChoice';
import { startConversationReportTurn } from '../../ragConversation/startConversationReportTurn';
import { useConversationPresentationSnapshot } from '../../ragConversation/useConversationPresentationSnapshot';
import { OverviewRetainedDailyWidget } from './OverviewRetainedDailyWidget';
import {
  readOverviewDailyReport,
  type OverviewDailyReportState as State,
} from './readOverviewDailyReport';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';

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
  const allowed = useRef(false);
  const settled = useRef(false);
  const ownerCurrent = useRef<(() => boolean) | undefined>(undefined);
  const witness =
    useRef<ReturnType<typeof watchSavedReportNativeProtection>>(undefined);
  const failedDate = useRef<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const abort = useCallback(() => {
    allowed.current = false;
    settled.current = false;
    ownerCurrent.current = undefined;
    witness.current = undefined;
    displaying.current?.abort();
    displaying.current = undefined;
  }, []);
  const invalidate = useCallback(() => {
    abort();
    setRead({ status: 'loading' });
    refresh();
  }, [abort]);
  const confirmForeground = useCallback(() => {
    const native = conversationExecutionNative();
    const admitted = witness.current;
    return confirmRetainedNativeForeground(
      native,
      displaying.current?.signal,
      async () => (await admitted?.confirm('retained')) === true,
    );
  }, []);
  const { accessVersion, canAccess, canAct, canPresent } =
    useRetainedRouteDataAccess(
      active,
      ownership,
      invalidate,
      abort,
      () => settled.current && ownerCurrent.current?.() !== false,
      confirmForeground,
      actionsCurrent,
    );
  useRetainedNativeUnlock(active, canAccess, invalidate, settled);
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
    const revoked = () => {
      if (displaying.current !== controller || signal.aborted) return;
      abort();
      setRead({ status: 'error' });
    };
    setRead({ status: 'loading' });
    const native = watchSavedReportNativeProtection(
      signal,
      revoked,
      undefined,
      () => settled.current && ownerCurrent.current?.() !== false,
    );
    witness.current = native;
    const load = async () => {
      try {
        if (!native || !(await native.confirm()) || !current()) return;
        allowed.current = true;
        const next = await readOverviewDailyReport({
          identity,
          feature: dailyReport,
          resolve: dailyReportSources,
          signal,
          current,
        });
        if (next && (await native.confirm()) && current()) {
          ownerCurrent.current =
            next.status === 'saved' ? next.value.presentationOwner : undefined;
          settled.current =
            (next.status === 'empty' && failedDate.current !== identity.key) ||
            ownerCurrent.current?.() === true;
          setRead(
            next.status === 'empty' && failedDate.current === identity.key
              ? { status: 'error' }
              : next,
          );
        }
      } catch {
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
    allowed.current &&
    Boolean(todayKey) &&
    Boolean(session && canSelectConversationChoice(store, session));
  const start = () => {
    if (!canCreate || creating.current || !canAct() || !allowed.current) return;
    const operation = startConversationReportTurn(
      store,
      canAct,
      services.sendRagMessage,
      undefined,
      'direct-user-tap',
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
      if (canAccess()) invalidate();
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
    allowed.current &&
    read.status === 'saved' &&
    read.value.context.identity.key === todayKey &&
    read.value.presentationOwner?.() !== false;
  return (
    <OverviewRetainedDailyWidget
      covered={!viewing && read.status !== 'saved'}
      read={
        read.status === 'saved' && !allowedBody ? { status: 'error' } : read
      }
      busy={busy}
      disabled={!canCreate}
      onCreate={start}
      dailyReportSources={dailyReportSources}
      onOpenSource={
        onOpenSource &&
        (source => {
          if (
            canAct() &&
            displaying.current?.signal.aborted === false &&
            allowed.current &&
            ownerCurrent.current?.() !== false
          )
            onOpenSource(source);
        })
      }
      canAct={canAct}
      invalidate={invalidate}
    />
  );
}
