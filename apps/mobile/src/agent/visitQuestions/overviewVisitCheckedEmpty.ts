import {
  deferEvidenceAdapter,
  observeUntilAbort,
  runMultiAgentWorkflow,
  type EvidenceSearchTool,
  type MultiAgentInvocation,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { t } from '../../i18n';
import type { CaptureVisitPeriodEmpty } from './overviewVisitPeriodEmptyProof';
import type { VisitQuestionTaskResult } from './taskContract';

type Owner = MultiAgentWorkflowOptions<VisitQuestionTaskResult>;

export function overviewLocalPeriodTool(tools: readonly EvidenceSearchTool[]) {
  return tools.find(
    item =>
      item.id === 'local-health-context' &&
      item.sourceKind === 'personal_record' &&
      item.execution === 'local_read_only',
  );
}

/** Empty topic aggregates are not records. Keep every other tool and require
 * an accepted local read plus the same current protected period snapshot. */
export async function runCheckedEmptyOverviewVisit(
  owner: Owner,
  prefetchTools: readonly EvidenceSearchTool[],
  captureEmpty: CaptureVisitPeriodEmpty,
  invocation: MultiAgentInvocation,
  signal: AbortSignal,
) {
  const cancelled = () =>
    ({ kind: 'early', early: { status: 'cancelled' } }) as const;
  const captured = await observeUntilAbort(
    deferEvidenceAdapter(signal, () => captureEmpty(signal)),
    signal,
  );
  if (signal.aborted || captured.kind === 'cancelled') return cancelled();
  const capture = captured.kind === 'value' ? captured.value : undefined;
  const stock = overviewLocalPeriodTool(owner.tools);
  const canonical = capture && stock && overviewLocalPeriodTool(prefetchTools);
  const checked = canonical
    ? {
        ...owner,
        tools: owner.tools.map(tool => (tool === stock ? canonical : tool)),
      }
    : owner;
  let completedRead = false;
  let receivedEvidence = false;
  let readFailed = false;
  const result = await runMultiAgentWorkflow(checked, {
    ...invocation,
    signal,
    onToolEvent(event) {
      if (event.status === 'completed') {
        completedRead ||=
          event.operationRunId === owner.execution.operationRunId &&
          event.toolName === canonical?.id &&
          event.inputSummary.sourceKind === 'personal_record' &&
          event.resultSummary?.referenceCount === 0;
        receivedEvidence ||=
          event.sources.length > 0 ||
          (event.resultSummary?.referenceCount ?? 0) > 0;
      }
      readFailed ||=
        event.status === 'failed' ||
        event.status === 'interrupted' ||
        event.status === 'cancelled';
      invocation.onToolEvent?.(event);
    },
  });
  if (signal.aborted) return cancelled();
  if (
    capture &&
    result.status === 'needs_clarification' &&
    !result.providerErrorCode &&
    completedRead &&
    !receivedEvidence &&
    !readFailed &&
    !signal.aborted &&
    result.coverage?.every(
      row =>
        row.returnedCount === 0 &&
        !row.unavailable &&
        !row.gaps.length &&
        !row.truncated &&
        !row.nextCursor,
    ) !== false
  ) {
    // Recapturing protected state runs outside the graph as well. A late
    // native answer cannot turn a cancelled operation into an empty result.
    const proof = await observeUntilAbort(
      deferEvidenceAdapter(
        signal,
        async () =>
          (await owner.revalidateEvidence([], signal)) &&
          !signal.aborted &&
          (await capture()),
      ),
      signal,
    );
    if (signal.aborted || proof.kind === 'cancelled') return cancelled();
    if (proof.kind === 'value' && proof.value)
      return {
        kind: 'early',
        early: {
          status: 'no_evidence',
          emptyScope: 'recent_local_health',
          message: t('overview.widget.visit.recentHealthEmpty'),
        },
      } as const;
  }
  return { kind: 'result', result } as const;
}
