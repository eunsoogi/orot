import { createElement, useEffect, type ReactElement } from 'react';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import type { SummaryState } from './OverviewHealthSummaryResult';

/** Expose the stock view with its admitted handoff status, not its JSX shape. */
export function startupCanonicalReportPresentation(
  settled: boolean,
  view: ReactElement,
) {
  return { settled, view };
}

/** Retire the local generation guard when this route actually unmounts. */
export function useRetireReportActionOnUnmount(ref: {
  current: Promise<unknown> | undefined;
}) {
  useEffect(
    () => () => {
      ref.current = undefined;
    },
    [ref],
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

/** Render the canonical Summary fallback without certifying a pending or retired lease. */
export function startupSummaryFallbackPresentation(
  state: SummaryState,
  busy: boolean,
  key: string,
  current: () => boolean,
  admittedLease: boolean,
  create: () => void,
  disabled: boolean,
) {
  const status =
    busy ||
    state.status === 'saved' ||
    (state.status === 'source-changed' && (state.key !== key || !current()))
      ? 'loading'
      : state.status;
  return startupCanonicalReportPresentation(
    status !== 'loading' && admittedLease && current(),
    createElement(OverviewArtifactWidget, {
      intent: 'health-summary',
      onCreate: create,
      disabled,
      state: { status },
    }),
  );
}
