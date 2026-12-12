import { savedHealthSummaryLauncher } from '../../ragConversation/healthSummary';
import { reportOverviewRead } from '../../storage/overviewReadDiagnostics';
import {
  startupCanonicalReportPresentation as presentation,
  startupSummaryFallbackPresentation,
} from './startupCanonicalReportPresentation';
import { useCallback, useEffect, useRef, useState } from 'react';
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
import { selectionSettledWithoutLease } from './selectionSettledWithoutLease';
import { useStartupReportHandoff } from './StartupOverviewReportViews';
import { useRestoreHeldSelection } from './useShownReport';
import { useResumeSkippedRead } from './useResumeSkippedRead';
import { useShownSummary, type ShownSummaryTurn } from './shownSummaryTurn';
import { useSummarySaveRetry } from './useSummarySaveRetry';
import { keepShownSummary, useSummaryReadEpoch } from './useSummaryReadEpoch';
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
  const failed = useRef<string | undefined>(undefined);
  const [state, setState] = useState<SummaryState>({ status: 'loading' });
  const readFailed = useRef(false);
  // The key whose read owns `state`. An earlier key's state (say, before the
  // lease attached) must not hand the startup Summary over to this key.
  const stateKey = useRef<string | undefined>(undefined);
  const shownTurn = useRef<ShownSummaryTurn | undefined>(undefined);
  const { epoch, settled, ver, abort, invalidate, revalidate } =
    useSummaryReadEpoch(setState, shownTurn);
  const { sourceDeleted, tracked, keeps, showSaved, showEmpty } =
    useShownSummary(store, invalidate, shownTurn, revalidate);
  const access = useOverviewSavedReportAccess(
    active,
    ownership,
    invalidate,
    abort,
    () => settled.current,
    actionsCurrent,
    sourceDeleted,
  );
  const { canAccess, canPresent, ownsData } = access;
  const skip = useResumeSkippedRead(revalidate, ownsData);
  const selection = useOverviewHealthSummarySelection(store, ownsData);
  const { snapshot, session, lease, latest, key } = useRestoreHeldSelection(
    selection.snapshot.activeId,
    Boolean(selection.session?.restoring),
    tracked,
    selection,
  );
  useEffect(() => {
    const asked = latest.current;
    const keep = keeps(asked, ownsData() && asked.key === key);
    if (skip(!ownsData()) || asked.key !== key) return;
    const controller = new AbortController();
    epoch.current = controller;
    stateKey.current = asked.key;
    const cleanup = () => {
      if (epoch.current === controller) abort();
      else controller.abort();
    };
    if (keep) {
      // The same displayed Summary, reselected: no loading, no read.
      settled.current = true;
      setState(shown =>
        shown.status === 'saved' ? { ...shown, key: asked.key } : shown,
      );
      return cleanup;
    }
    // Data ownership is the exact selection and this read. Covering the
    // route retires actions only; cleanup aborts on unmount or a new key.
    const owns = () =>
      epoch.current === controller &&
      !controller.signal.aborted &&
      currentOverviewHealthSummaryKey(store) === asked.key &&
      ownsOverviewHealthSummarySelection(store, snapshot.activeId, asked.lease);
    // A denied read retires its epoch; a failed or dropped one can re-read.
    const fail = (denied = false) => {
      if (epoch.current !== controller || controller.signal.aborted) return;
      if (denied) abort();
      else readFailed.current = true;
      setState({ status: 'error' });
    };
    setState(keepShownSummary);
    readFailed.current = false;
    const read = async () => {
      try {
        if (!asked.lease && !asked.candidate) {
          settled.current = true;
          if (failed.current !== asked.key) showEmpty(snapshot.activeId);
          setState({
            status: failed.current === asked.key ? 'error' : 'empty',
          });
          return;
        }
        if (!asked.lease) return fail(true);
        const { value } = await readWithOverviewSummaryContinuity(
          openStorage,
          asked.lease,
          asked.candidate,
          owns,
          startup(),
        );
        if (!owns()) return fail();
        settled.current = value !== undefined;
        if (value?.status === 'unsaved')
          return setState({ ...value, key: asked.key });
        if (value?.status === 'saved') {
          showSaved(asked, value.target.summary?.id, snapshot.activeId);
          setState({ status: 'saved', value, key: asked.key });
          return;
        }
        // Generation already reports its own failure; an authorized empty
        // archive read is not a storage failure.
        const empty = value === null;
        readFailed.current = value === undefined;
        if (empty) showEmpty(snapshot.activeId);
        setState({ status: empty ? 'empty' : 'error' });
      } catch (error) {
        reportOverviewRead('summary_read', { error });
        fail();
      }
    };
    read();
    return cleanup;
  }, [
    abort,
    skip,
    epoch,
    settled,
    ownsData,
    invalidate,
    key,
    latest,
    openStorage,
    ownership,
    snapshot.activeId,
    store,
    startup,
    keeps,
    showSaved,
    showEmpty,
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
    [canAccess, epoch, key, lease, renderedEpoch, snapshot.activeId, store],
  );
  const generation = useOverviewHealthSummaryGeneration({
    current,
    actionsCurrent: access.canActForCurrentRender,
    canPresentAction: access.canPresentAction,
    store,
    session,
    activeId: snapshot.activeId,
    key,
    failed,
    invalidate: revalidate,
    send: services.sendRagMessage,
  });
  const { canAct, disabled, create, busy } = generation;
  const saveRetry = useSummarySaveRetry(store, state, latest, canAct);
  if (!active) return undefined;
  const viewing = current();
  // A Summary kept through a re-read stays shown, but it settles the startup
  // handoff only for the key it was read with.
  if ((viewing || canPresent()) && state.status === 'saved')
    return presentation(
      viewing && state.key === key,
      <OverviewHealthSummaryResult
        {...navigation}
        current={current}
        canAct={canAct}
        create={create}
        disabled={disabled}
        blocked={generation.blocked}
        actionBusy={busy}
        validated={state.value}
        visibleOwner={{ store, mountedSession: snapshot.activeId }}
        resolve={services.resolveArchivedCitation}
      />,
      invalidate,
      savedHealthSummaryLauncher(state.value.result),
    );
  return startupSummaryFallbackPresentation(
    !ownsData() && !canPresent() ? { status: 'loading' } : state,
    Boolean(session?.restoring),
    current,
    Boolean(lease) && stateKey.current === key,
    create,
    { ...generation, allowReload: access.canActForCurrentRender },
    saveRetry,
    readFailed.current,
    selectionSettledWithoutLease(session, lease) &&
      stateKey.current === key &&
      ownsData(),
    invalidate,
  );
}
