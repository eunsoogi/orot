import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import { dailyReportPresentation } from '../../aiFeatures/integration/conversationDailyReportText';
import { DailyReportSourceLinks } from '../../aiFeatures/integration/DailyReportSourceLinks';
import { todayIdentity } from '../../aiFeatures/integration/dailyReportTodayIdentity';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import { useGeneratedReportAccess } from '../../generatedReports/useGeneratedReportAccess';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { ConversationDailyReportIdentity } from '../../ragConversation/ConversationMessageReceipt';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { canSelectConversationChoice } from '../../ragConversation/selectConversationChoice';
import { startConversationReportTurn } from '../../ragConversation/startConversationReportTurn';
import { useConversationPresentationSnapshot } from '../../ragConversation/useConversationPresentationSnapshot';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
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
  const failedDate = useRef<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const abort = useCallback(() => {
    allowed.current = false;
    displaying.current?.abort();
    displaying.current = undefined;
  }, []);
  const invalidate = useCallback(() => {
    abort();
    setRead({ status: 'loading' });
    refresh();
  }, [abort]);
  const { accessVersion, canAccess } = useGeneratedReportAccess(
    active,
    ownership,
    invalidate,
    abort,
  );
  useEffect(() => {
    if (!active) return;
    try {
      return conversationExecutionNative()?.subscribe(event => {
        if (event.kind === 'protectedData' && event.available && canAccess())
          invalidate();
      });
    } catch {
      // The protected reader fails closed; an unavailable bridge is not an unlock.
    }
  }, [active, canAccess, invalidate]);
  const snapshot = useConversationPresentationSnapshot(store, canAccess);
  const session = snapshot.sessions.find(item => item.id === snapshot.activeId);
  const todayKey = active ? todayIdentity()?.key : undefined;
  // Only a new settled report identity can wake this read; streamed prose is
  // not a report and must not repeat SQL/source validation.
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
    const native = watchSavedReportNativeProtection(signal, revoked);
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
        if (next && (await native.confirm()) && current())
          setRead(
            next.status === 'empty' && failedDate.current === identity.key
              ? { status: 'error' }
              : next,
          );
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

  const canAct = () => canAccess() && actionsCurrent?.() !== false;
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
  if (!canAccess()) return undefined;
  const target =
    allowed.current &&
    read.status === 'saved' &&
    read.value.context.identity.key === todayKey
      ? {
          identity: read.value.context.identity,
          runId: read.value.runId,
          revision: read.value.revision,
        }
      : undefined;
  return (
    <OverviewArtifactWidget
      intent="daily-report"
      onCreate={start}
      disabled={!canCreate}
      state={
        busy
          ? { status: 'loading' }
          : target && read.status === 'saved'
            ? {
                status: 'settled',
                artifact: {
                  report: dailyReportPresentation(read.value),
                  metadata: <ConversationDailyReportIdentity report={target} />,
                  sources: onOpenSource ? (
                    <DailyReportSourceLinks
                      identity={target.identity}
                      runId={target.runId}
                      revision={target.revision}
                      resolve={dailyReportSources}
                      allowAction={canAct}
                      onOpen={source => {
                        if (
                          canAct() &&
                          displaying.current?.signal.aborted === false &&
                          allowed.current
                        )
                          onOpenSource(source);
                      }}
                      onStale={invalidate}
                      testIDPrefix="overview-daily-report-source"
                    />
                  ) : undefined,
                },
              }
            : { status: read.status === 'saved' ? 'error' : read.status }
      }
    />
  );
}
