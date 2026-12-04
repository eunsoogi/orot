import {
  startupCanonicalReportPresentation as presentation,
  startupSummaryFallbackPresentation,
} from './startupCanonicalReportPresentation';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { useOverviewSavedReportAccess } from './useOverviewSavedReportAccess';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { useOverviewHealthSummaryGeneration } from './useOverviewHealthSummaryGeneration';
import {
  currentOverviewHealthSummaryKey,
  useOverviewHealthSummarySelection,
} from './useOverviewHealthSummarySelection';
import { subscribeConversationVisibility } from '../../storage/conversationVisibilityEvents';
import {
  OverviewHealthSummaryResult,
  type SummaryState,
  type SummarySourceNavigation,
} from './OverviewHealthSummaryResult';
import {
  ownsOverviewHealthSummarySelection,
  openOverviewHealthSummaryStorage,
} from './overviewHealthSummaryRead';
import { readWithOverviewSummaryContinuity } from './readOverviewSummaryWithContinuity';
import { useStartupReportHandoff } from './StartupOverviewReportViews';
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
  const startup = useStartupReportHandoff();
  const epoch = useRef<AbortController | undefined>(undefined);
  const failed = useRef<string | undefined>(undefined);
  const [state, setState] = useState<SummaryState>({ status: 'loading' });
  const [ver, wake] = useReducer((n: number) => n + 1, 0);
  const settled = useRef(false);
  const abort = useCallback(() => {
    epoch.current?.abort();
    epoch.current = undefined;
    settled.current = false;
  }, []);
  const invalidate = useCallback(() => {
    abort();
    setState({ status: 'loading' });
    wake();
  }, [abort]);
  const { canAccess, canPresent, ownsData, actionVersion } =
    useOverviewSavedReportAccess(
      active,
      ownership,
      invalidate,
      abort,
      () => settled.current,
      actionsCurrent,
    );
  const leaseId = store.savedReportLease(store.getSnapshot().activeId)?.id;
  // Another conversation's visibility change leaves this Summary untouched.
  useEffect(
    () =>
      subscribeConversationVisibility(changed => {
        if (changed === undefined || changed === leaseId) invalidate();
      }),
    [invalidate, leaseId],
  );
  const { snapshot, session, lease, latest, key } =
    useOverviewHealthSummarySelection(store, ownsData);
  useEffect(() => {
    if (!ownsData()) return;
    const asked = latest.current;
    if (asked.key !== key) return;
    const controller = new AbortController();
    epoch.current = controller;
    // Data ownership is the exact selection and this read. Covering the
    // route retires actions only; cleanup aborts on unmount or a new key.
    const owns = () =>
      epoch.current === controller &&
      !controller.signal.aborted &&
      currentOverviewHealthSummaryKey(store) === asked.key &&
      ownsOverviewHealthSummarySelection(store, snapshot.activeId, asked.lease);
    const current = () => owns();
    const deny = () => {
      if (epoch.current !== controller || controller.signal.aborted) return;
      abort();
      setState({ status: 'error' });
    };
    setState({ status: 'loading' });
    const read = async () => {
      try {
        if (!asked.lease && !asked.candidate) {
          settled.current = true;
          setState({
            status: failed.current === asked.key ? 'error' : 'empty',
          });
          return;
        }
        if (!asked.lease) return deny();
        const { value } = await readWithOverviewSummaryContinuity(
          openStorage,
          asked.lease,
          asked.candidate,
          current,
          startup(),
        );
        if (!current()) return;
        settled.current = value === null || value?.status === 'saved';
        if (value?.status === 'saved') {
          setState({ status: 'saved', value, key: asked.key });
        } else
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
    ownsData,
    invalidate,
    key,
    latest,
    openStorage,
    ownership,
    snapshot.activeId,
    store,
    startup,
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
        currentOverviewHealthSummaryKey(store) === key &&
        store.getSnapshot().activeId === snapshot.activeId &&
        stableJson(store.savedReportLease(snapshot.activeId)) ===
          stableJson(lease),
      ),
    [canAccess, key, lease, renderedEpoch, snapshot.activeId, store],
  );
  const renderAction = actionVersion.current;
  const generationActionsCurrent = () =>
    actionVersion.current === renderAction && actionsCurrent?.() !== false;
  const { canAct, disabled, create, busy } = useOverviewHealthSummaryGeneration(
    {
      current,
      actionsCurrent: generationActionsCurrent,
      store,
      session,
      activeId: snapshot.activeId,
      key,
      failed,
      invalidate,
      send: services.sendRagMessage,
    },
  );
  if (!active) return undefined;
  const viewing = current();
  if (
    (viewing || canPresent()) &&
    state.status === 'saved' &&
    state.key === key
  )
    return presentation(
      viewing,
      <OverviewHealthSummaryResult
        {...navigation}
        current={current}
        canAct={canAct}
        create={create}
        disabled={disabled}
        actionBusy={busy}
        validated={state.value}
        visibleOwner={{ store, mountedSession: snapshot.activeId }}
        resolve={services.resolveArchivedCitation}
      />,
    );
  return startupSummaryFallbackPresentation(
    !ownsData() && !canPresent() ? { status: 'loading' } : state,
    Boolean(session?.restoring),
    current,
    Boolean(lease),
    create,
    disabled,
    busy,
  );
}
