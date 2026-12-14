import {
  createElement,
  useLayoutEffect,
  useSyncExternalStore,
  type ReactElement,
} from 'react';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import type { savedHealthSummaryLauncher } from '../../ragConversation/healthSummary';
import type { SummaryState } from './OverviewHealthSummaryResult';
import type { OverviewWidgetBlockedState } from './overviewWidgetBlocked';
import type { OverviewSummarySaveRetry } from './useSummarySaveRetry';

/** Expose the stock view with its admitted handoff status, not its JSX shape. */
export function startupCanonicalReportPresentation(
  settled: boolean,
  view: ReactElement,
  /** Read the saved report again at any time (#3260), for its display owner. */
  reload?: () => void,
  summarySaved?: ReturnType<typeof savedHealthSummaryLauncher>,
  status?: 'empty' | 'loading' | 'error' | 'unsaved',
  settledWithoutArchiveLease = false,
) {
  const receipt =
    !settled || status === 'loading' || status === 'unsaved'
      ? undefined
      : status === 'empty'
        ? 'verified-empty'
        : status === 'error'
          ? 'unavailable'
          : 'ready';
  return {
    settled,
    view,
    reload,
    summarySaved,
    receipt,
    settledWithoutArchiveLease,
  } as const;
}

/** Retire a pending action when the route unmounts or its selection changes. */
export function useRetireReportActionOnUnmount(
  ref: {
    current: Promise<unknown> | undefined;
  },
  owner: object,
) {
  useLayoutEffect(
    () => () => {
      ref.current = undefined;
    },
    [ref, owner],
  );
}

// Exact live-owner key for retaining a staged frame until its canonical handoff.
export function possibilityHandoffKey(
  session:
    | Pick<ConversationSession, 'id' | 'modelSelectionAdmissionRevision'>
    | undefined,
  lease: { id: string; version: number } | null | undefined,
) {
  return JSON.stringify([
    session?.id,
    lease?.id,
    lease?.version,
    session?.modelSelectionAdmissionRevision,
  ]);
}

function subscribePossibilityPhase(change: () => void) {
  const subscription = subscribeToAppStateChanges(change);
  return () => subscription.remove();
}
const possibilityPhaseSnapshot = () => AppState.currentState;

/** Keep the active phase and the exact live owner together for startup adoption. */
export function usePossibilityHandoff(
  session: Parameters<typeof possibilityHandoffKey>[0],
  lease: Parameters<typeof possibilityHandoffKey>[1],
) {
  const phase = useSyncExternalStore(
    subscribePossibilityPhase,
    possibilityPhaseSnapshot,
  );
  return { phase, displayKey: possibilityHandoffKey(session, lease) };
}

/** Render the canonical Summary fallback without certifying a pending or retired lease. */
export function startupSummaryFallbackPresentation(
  state: SummaryState,
  restoring: boolean,
  current: () => boolean,
  admittedLease: boolean,
  create: () => void,
  action: {
    readonly disabled: boolean;
    readonly notice?: string;
    readonly busy: boolean;
    readonly blocked?: OverviewWidgetBlockedState;
    readonly allowReload?: () => boolean;
  },
  saveRetry?: OverviewSummarySaveRetry,
  /** The last read failed; `reload` is then offered again (#3150). */
  readFailed = false,
  /** The model selection finished without a saved-report lease, so this
   * key's own result is final (#3260). */
  finalWithoutLease = false,
  reload?: () => void,
) {
  const status =
    restoring || state.status === 'saved' ? 'loading' : state.status;
  // A still-open read offers it too, once the shared time-out shows.
  const onRetry =
    reload &&
    !(
      state.status === 'error' &&
      state.message === 'overview.widget.summary.unrecoverable'
    ) &&
    (status === 'loading' || (state.status === 'error' && readFailed))
      ? () => {
          if (action.allowReload?.() !== false) reload();
        }
      : undefined;
  return startupCanonicalReportPresentation(
    status !== 'loading' && ((admittedLease && current()) || finalWithoutLease),
    createElement(OverviewArtifactWidget, {
      intent: 'health-summary',
      onCreate: create,
      disabled: action.disabled,
      message: state.status === 'error' ? state.message : undefined,
      notice: action.notice,
      actionBusy: action.busy,
      verifiedEmptyAnalysis: status === 'empty' && admittedLease && current(),
      blocked: action.blocked,
      onRetry,
      state:
        state.status === 'unsaved' && status === 'unsaved'
          ? { status, reason: state.reason, saveRetry }
          : { status: status === 'unsaved' ? 'loading' : status },
    }),
    reload,
    undefined,
    status,
    finalWithoutLease,
  );
}
