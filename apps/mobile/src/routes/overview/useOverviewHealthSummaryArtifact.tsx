import {
  startupCanonicalReportPresentation as presentation,
  useRetireReportActionOnUnmount,
} from './startupCanonicalReportPresentation';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import { useGeneratedReportAccess } from '../../generatedReports/useGeneratedReportAccess';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { entryIntentSender } from '../../ragConversation/entryIntentSender';
import {
  canSelectConversationChoice,
  selectConversationChoice,
} from '../../ragConversation/selectConversationChoice';
import { useConversationPresentationSnapshot } from '../../ragConversation/useConversationPresentationSnapshot';
import { subscribeConversationVisibility } from '../../storage/conversationVisibilityEvents';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import {
  OverviewHealthSummaryResult,
  type SummaryState,
  type SummarySourceNavigation,
} from './OverviewHealthSummaryResult';
import {
  canReadOverviewHealthSummary,
  newestOverviewHealthSummary,
  ownsOverviewHealthSummarySelection,
  openOverviewHealthSummaryStorage,
  readOverviewHealthSummary,
} from './overviewHealthSummaryRead';
import { useOverviewSummaryUnlock } from './useOverviewSummaryUnlock';
export type OverviewHealthSummaryOwner = SummarySourceNavigation & {
  readonly active: boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly actionsCurrent?: () => boolean;
  readonly store: ConversationSessions;
  readonly services: Pick<
    AiFeatureServices,
    'sendRagMessage' | 'resolveArchivedCitation'
  >;
  readonly openStorage?: typeof openOverviewHealthSummaryStorage;
};
export function useOverviewHealthSummaryArtifact(
  input: OverviewHealthSummaryOwner,
) {
  return useOverviewHealthSummaryArtifactState(input)?.view;
}
export function useOverviewHealthSummaryArtifactState({
  active,
  ownership,
  actionsCurrent,
  store,
  services,
  openStorage = openOverviewHealthSummaryStorage,
  ...navigation
}: OverviewHealthSummaryOwner) {
  const epoch = useRef<AbortController | undefined>(undefined);
  const start = useRef<Promise<unknown> | undefined>(undefined);
  const failed = useRef<string | undefined>(undefined);
  const [state, setState] = useState<SummaryState>({ status: 'loading' });
  const [ver, wake] = useReducer((n: number) => n + 1, 0);
  const [busy, setBusy] = useState(false);
  const protect =
    useRef<ReturnType<typeof watchSavedReportNativeProtection>>(undefined);
  const abort = useCallback(() => {
    epoch.current?.abort();
    epoch.current = undefined;
    protect.current = undefined;
  }, []);
  const invalidate = useCallback(() => {
    abort();
    setState({ status: 'loading' });
    wake();
  }, [abort]);
  const { canAccess, accessVersion } = useGeneratedReportAccess(
    active,
    ownership,
    invalidate,
    abort,
  );
  useOverviewSummaryUnlock(active, canAccess, invalidate);
  useEffect(() => subscribeConversationVisibility(invalidate), [invalidate]);
  const snapshot = useConversationPresentationSnapshot(store, canAccess);
  const session = snapshot.sessions.find(
    value => value.id === snapshot.activeId,
  );
  const candidate = newestOverviewHealthSummary(session);
  const lease = canReadOverviewHealthSummary(session)
    ? store.savedReportLease(snapshot.activeId)
    : undefined;
  const key = stableJson([snapshot.activeId, lease, candidate]);
  const latest = useRef({ key, lease, candidate });
  latest.current = { key, lease, candidate };
  useEffect(() => {
    if (!canAccess()) return;
    const asked = latest.current;
    if (asked.key !== key) return;
    const controller = new AbortController();
    epoch.current = controller;
    const current = () =>
      epoch.current === controller &&
      !controller.signal.aborted &&
      canAccess() &&
      latest.current.key === asked.key &&
      ownsOverviewHealthSummarySelection(store, snapshot.activeId, asked.lease);
    const deny = () => {
      if (!current()) return;
      abort();
      setState({ status: 'error' });
    };
    setState({ status: 'loading' });
    const native = watchSavedReportNativeProtection(controller.signal, deny);
    const read = async () => {
      try {
        if (!native || !(await native.confirm()) || !current()) return;
        protect.current = native;
        if (!asked.lease && !asked.candidate) {
          setState({
            status: failed.current === asked.key ? 'error' : 'empty',
          });
          return;
        }
        if (!asked.lease) return deny();
        const value = await readOverviewHealthSummary(
          openStorage,
          asked.lease,
          asked.candidate,
          current,
        );
        if (!(await native.confirm()) || !current()) return;
        if (value?.status === 'saved')
          setState({ status: 'saved', value, key: asked.key });
        else if (value) setState({ status: value.status, key: asked.key });
        else
          setState({
            status:
              value === null && failed.current !== asked.key
                ? 'empty'
                : 'error',
          });
      } catch {
        if (current()) setState({ status: 'error' });
      }
    };
    read();
    return () => {
      if (epoch.current === controller) abort();
      else controller.abort();
    };
  }, [
    abort,
    accessVersion,
    canAccess,
    key,
    openStorage,
    snapshot.activeId,
    store,
    ver,
  ]);
  const renderedEpoch = epoch.current;
  const current = useCallback(
    () =>
      Boolean(
        renderedEpoch &&
        epoch.current === renderedEpoch &&
        !renderedEpoch.signal.aborted &&
        canAccess() &&
        latest.current.key === key &&
        store.getSnapshot().activeId === snapshot.activeId &&
        stableJson(store.savedReportLease(snapshot.activeId)) ===
          stableJson(lease),
      ),
    [canAccess, key, lease, renderedEpoch, snapshot.activeId, store],
  );
  const canAct = () => current() && actionsCurrent?.() !== false;
  const disabled =
    busy ||
    !canAct() ||
    !protect.current ||
    !session ||
    !canSelectConversationChoice(store, session);
  const create = async () => {
    const native = protect.current;
    if (disabled || start.current || !native || !canAct()) return;
    // Own the synchronous tap before the protected native probe yields.
    const operation = (async () => {
      if (!(await native.confirm()) || !canAct()) return;
      if (!selectConversationChoice(store, 'health-summary', canAct)) return;
      const selected = store
        .getSnapshot()
        .sessions.find(row => row.id === snapshot.activeId);
      if (!selected?.entryPrompt || !canAct()) return;
      failed.current = undefined;
      await store.sendQuickPrompt(
        selected.id,
        selected.entryPrompt,
        entryIntentSender(store, selected.id, services.sendRagMessage),
      );
      if (
        store.getSnapshot().sessions.find(row => row.id === selected.id)
          ?.error &&
        current()
      )
        failed.current = key;
    })();
    start.current = operation;
    setBusy(true);
    try {
      await operation;
    } catch {
      if (current()) failed.current = key;
    } finally {
      if (start.current === operation) {
        start.current = undefined;
        setBusy(false);
        if (current()) invalidate();
      }
    }
  };
  useRetireReportActionOnUnmount(start);
  if (!canAccess()) return undefined;
  if (!busy && state.status === 'saved' && state.key === key && current())
    return presentation(
      true,
      <OverviewHealthSummaryResult
        {...navigation}
        current={current}
        canAct={canAct}
        create={create}
        disabled={disabled}
        validated={state.value}
        visibleOwner={{ store, mountedSession: snapshot.activeId }}
        resolve={services.resolveArchivedCitation}
      />,
    );
  const status =
    busy ||
    state.status === 'saved' ||
    session?.restoring ||
    (state.status === 'source-changed' && (state.key !== key || !current()))
      ? 'loading'
      : state.status;
  return presentation(
    status !== 'loading' && Boolean(lease) && current(),
    <OverviewArtifactWidget
      intent="health-summary"
      onCreate={create}
      disabled={disabled}
      state={{ status }}
    />,
  );
}
