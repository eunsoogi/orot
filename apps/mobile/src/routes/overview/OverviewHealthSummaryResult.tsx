import { attachOverviewSummary } from '../../conversationTools/overviewSummaryReceipt';
import { useCallback, useLayoutEffect, useRef } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { ColdConversationSourceOwner } from '../../aiFeatures/integration/coldConversationSourceResolvers';
import {
  ResolveArchivedCitationContext,
  type ResolveArchivedCitation,
  useArchivedCitationOpen,
} from '../../ragConversation/useArchivedCitationOpen';
import type { readOverviewHealthSummary } from './overviewHealthSummaryRead';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';

export type ReadSummary = Extract<
  Awaited<ReturnType<typeof readOverviewHealthSummary>>,
  { status: 'saved' }
>;

export type SummarySourceNavigation = {
  readonly onOpenSource: (
    reference: EvidenceReference,
    owner?: ColdConversationSourceOwner,
  ) => void;
  readonly onLinkError: () => void;
};

type Props = SummarySourceNavigation & {
  readonly validated: ReadSummary;
  readonly current: () => boolean;
  readonly create: () => void;
  readonly disabled: boolean;
  readonly visibleOwner?: {
    readonly store: object;
    readonly mountedSession: number;
  };
};

function Card({
  validated,
  current,
  create,
  disabled,
  onOpenSource,
  onLinkError,
  visibleOwner,
}: Props) {
  const latest = useRef(current);
  latest.current = current;
  const store = visibleOwner?.store;
  const mountedSession = visibleOwner?.mountedSession;
  useLayoutEffect(() => {
    const { target, result } = validated;
    if (
      !store ||
      mountedSession === undefined ||
      !target.summary ||
      !latest.current()
    )
      return;
    return attachOverviewSummary(store, {
      mountedSession,
      lease: { id: target.sessionId, version: target.sessionVersion },
      artifactId: target.turnId,
      summaryId: target.summary.id,
      revision: target.summary.revision,
      window: result.reference.window,
      current: () => latest.current(),
    });
  }, [mountedSession, store, validated]);
  const open = useArchivedCitationOpen(
    validated.target,
    (reference, owner) => {
      if (current()) onOpenSource(reference, owner);
    },
    () => {
      if (current()) onLinkError();
    },
  );
  return (
    <OverviewArtifactWidget
      intent="health-summary"
      onCreate={create}
      disabled={disabled}
      state={{
        status: 'settled',
        artifact: {
          summary: {
            result: validated.result,
            onOpenSource,
            onLinkError,
            openArchivedCitation: citation => {
              if (current()) open(citation);
            },
          },
        },
      }}
    />
  );
}

export function OverviewHealthSummaryResult(
  props: Props & { readonly resolve?: ResolveArchivedCitation },
) {
  const { current, resolve } = props;
  const guarded = useCallback<ResolveArchivedCitation>(
    async (target, ordinal, signal) => {
      if (!current() || signal.aborted) return;
      const selected = await resolve?.(target, ordinal, signal);
      return current() && !signal.aborted ? selected : undefined;
    },
    [current, resolve],
  );
  return (
    <ResolveArchivedCitationContext.Provider value={guarded}>
      <Card {...props} />
    </ResolveArchivedCitationContext.Provider>
  );
}
