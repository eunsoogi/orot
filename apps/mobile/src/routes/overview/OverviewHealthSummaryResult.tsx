import { OverviewReportRemoval } from './OverviewReportRemoval';
import { attachOverviewSummary } from '../../conversationTools/overviewSummaryReceipt';
import { useCallback, useLayoutEffect, useRef } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { ColdConversationSourceOwner } from '../../aiFeatures/integration/coldConversationSourceResolvers';
import {
  ResolveArchivedCitationContext,
  type ResolveArchivedCitation,
  useArchivedCitationOpen,
} from '../../ragConversation/useArchivedCitationOpen';
import type {
  readOverviewHealthSummary,
  UnsavedHealthSummaryStatus,
} from './overviewHealthSummaryRead';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import type { OverviewWidgetBlockedState } from './overviewWidgetBlocked';

export type ReadSummary = Extract<
  Awaited<ReturnType<typeof readOverviewHealthSummary>>,
  { status: 'saved' }
>;

/** The body of a settled committed result does not inherit source freshness.
 * `unsaved` is the newest generated Summary whose save failed: a known
 * outcome with a save retry, kept apart from a genuine read `error`. */
export type SummaryState =
  | {
      status: 'loading' | 'empty' | 'error';
      message?: import('../../i18n').TranslationKey;
    }
  | { status: 'unsaved'; reason: UnsavedHealthSummaryStatus; key: string }
  | { status: 'saved'; value: ReadSummary; key: string };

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
  readonly canAct?: () => boolean;
  readonly create: () => void;
  readonly disabled: boolean;
  /** Why `disabled` is set; a disabled action always states its reason. */
  readonly blocked?: OverviewWidgetBlockedState;
  readonly reload?: () => void;
  readonly notice?: string;
  readonly actionBusy?: boolean;
  readonly visibleOwner?: {
    readonly store: object;
    readonly mountedSession: number;
  };
};

function Card({
  validated,
  current,
  canAct = current,
  create,
  disabled,
  blocked,
  notice,
  reload,
  actionBusy,
  onOpenSource,
  onLinkError,
  visibleOwner,
}: Props) {
  const latest = useRef({ read: current, canAct });
  latest.current = { read: current, canAct };
  const store = visibleOwner?.store;
  const mountedSession = visibleOwner?.mountedSession;
  useLayoutEffect(() => {
    const { target, result } = validated;
    if (
      !store ||
      mountedSession === undefined ||
      !target.summary ||
      (result.analysis.savedSummary?.status === 'saved' &&
        result.analysis.savedSummary.sourceChanged === true) ||
      !latest.current.read()
    )
      return;
    return attachOverviewSummary(store, {
      mountedSession,
      lease: { id: target.sessionId, version: target.sessionVersion },
      artifactId: target.turnId,
      summaryId: target.summary.id,
      revision: target.summary.revision,
      window: result.reference.window,
      current: () => latest.current.canAct(),
    });
  }, [mountedSession, store, validated]);
  const open = useArchivedCitationOpen(
    validated.target,
    (reference, owner) => {
      if (latest.current.canAct()) onOpenSource(reference, owner);
    },
    () => {
      if (latest.current.canAct()) onLinkError();
    },
  );
  const saved = validated.result.analysis.savedSummary;
  return (
    <OverviewArtifactWidget
      intent="health-summary"
      onCreate={create}
      disabled={disabled}
      blocked={blocked}
      notice={notice}
      actionBusy={actionBusy}
      state={{
        status: 'settled',
        artifact: {
          previous: validated.previous,
          retryLatest:
            validated.previous && !validated.unrecoverable && reload
              ? () => {
                  if (canAct()) reload();
                }
              : undefined,
          summary: {
            result: validated.result,
            onOpenSource,
            onLinkError,
            controlsDisabled: actionBusy,
            openArchivedCitation: citation => {
              if (latest.current.canAct()) open(citation);
            },
          },
          ...(saved?.status === 'saved' && saved.documentNotices
            ? { documentNotices: saved.documentNotices }
            : {}),
        },
      }}
    />
  );
}

export function OverviewHealthSummaryResult(
  props: Props & { readonly resolve?: ResolveArchivedCitation },
) {
  const { current, canAct = current, resolve } = props;
  const guarded = useCallback<ResolveArchivedCitation>(
    async (target, ordinal, signal) => {
      if (!canAct() || signal.aborted) return;
      const selected = await resolve?.(target, ordinal, signal);
      return canAct() && !signal.aborted ? selected : undefined;
    },
    [canAct, resolve],
  );
  return (
    <ResolveArchivedCitationContext.Provider value={guarded}>
      <OverviewReportRemoval body={props.validated.result} current={canAct} />
      <Card {...props} />
    </ResolveArchivedCitationContext.Provider>
  );
}
