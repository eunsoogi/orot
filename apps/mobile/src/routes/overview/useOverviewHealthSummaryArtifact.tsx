import {
  startupCanonicalReportPresentation as presentation,
  startupSummaryFallbackPresentation,
} from './startupCanonicalReportPresentation';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { holdOverviewSavedReportContinuity } from '../../generatedReports/overviewSavedReportContinuity';
import { createOverviewReportSceneReceipt } from '../../generatedReports/overviewReportSceneReceipt';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import { hasOverviewProtectedSnapshot } from './OverviewProtectedSnapshot';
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
import { useRetainedNativeUnlock } from '../../navigation/confirmRetainedNativeForeground';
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
  const failed = useRef<string | undefined>(undefined);
  const [state, setState] = useState<SummaryState>({ status: 'loading' });
  const [ver, wake] = useReducer((n: number) => n + 1, 0);
  const protect =
    useRef<ReturnType<typeof watchSavedReportNativeProtection>>(undefined);
  const retained =
    useRef<ReturnType<typeof holdOverviewSavedReportContinuity>>(undefined);
  const settled = useRef(false);
  const abort = useCallback(() => {
    epoch.current?.abort();
    epoch.current = undefined;
    protect.current = undefined;
    retained.current = undefined;
    settled.current = false;
  }, []);
  const invalidate = useCallback(() => {
    abort();
    setState({ status: 'loading' });
    wake();
  }, [abort]);
  const { canAccess, canPresent, accessVersion, actionVersion } =
    useOverviewSavedReportAccess(
      active,
      ownership,
      invalidate,
      abort,
      retained,
      actionsCurrent,
    );
  useRetainedNativeUnlock(active, canAccess, invalidate, settled);
  useEffect(() => subscribeConversationVisibility(invalidate), [invalidate]);
  const { snapshot, session, lease, latest, key } =
    useOverviewHealthSummarySelection(store, canAccess);
  useEffect(() => {
    if (!canAccess()) return;
    const asked = latest.current;
    if (asked.key !== key) return;
    const controller = new AbortController();
    epoch.current = controller;
    const owns = () =>
      epoch.current === controller &&
      !controller.signal.aborted &&
      (ownership?.isCurrent() ?? true) &&
      currentOverviewHealthSummaryKey(store) === asked.key &&
      ownsOverviewHealthSummarySelection(store, snapshot.activeId, asked.lease);
    const current = () => owns() && canAccess();
    const deny = () => {
      if (epoch.current !== controller || controller.signal.aborted) return;
      abort();
      setState({ status: 'error' });
    };
    setState({ status: 'loading' });
    const native = watchSavedReportNativeProtection(
      controller.signal,
      deny,
      undefined,
      () => retained.current !== undefined && owns(),
    );
    const scene = createOverviewReportSceneReceipt(controller.signal, owns);
    const read = async () => {
      try {
        if (!native || !(await native.confirm()) || !current()) return;
        if (!(await scene.open()) || !current()) return deny();
        protect.current = native;
        if (!asked.lease && !asked.candidate) {
          setState({
            status: failed.current === asked.key ? 'error' : 'empty',
          });
          return;
        }
        if (!asked.lease) return deny();
        const { value, continuity } = await readWithOverviewSummaryContinuity(
          openStorage,
          asked.lease,
          asked.candidate,
          current,
          {
            signal: controller.signal,
            scene,
            owns,
            retire: reason => {
              if (epoch.current !== controller || controller.signal.aborted)
                return;
              if (reason === 'writer') invalidate();
              else deny();
            },
          },
        );
        if (!(await native.confirm()) || !current()) return;
        if (!(await scene.confirmRead()) || !current()) return deny();
        if (value?.status === 'saved') {
          retained.current = continuity;
          settled.current = continuity?.isRetained() === true;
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
    accessVersion,
    canAccess,
    invalidate,
    key,
    latest,
    openStorage,
    ownership,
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
      protect,
      failed,
      invalidate,
      send: services.sendRagMessage,
    },
  );
  if (!active) return undefined;
  const viewing = current();
  const shielded = hasOverviewProtectedSnapshot && canPresent();
  if ((viewing || shielded) && state.status === 'saved' && state.key === key)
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
        snapshot={
          hasOverviewProtectedSnapshot
            ? {
                certified: viewing,
                interactive: canAct(),
                onCovered: invalidate,
              }
            : undefined
        }
        visibleOwner={{ store, mountedSession: snapshot.activeId }}
        resolve={services.resolveArchivedCitation}
      />,
    );
  return startupSummaryFallbackPresentation(
    !canAccess() ? { status: 'loading' } : state,
    Boolean(session?.restoring),
    current,
    Boolean(lease),
    create,
    disabled,
    busy,
  );
}
