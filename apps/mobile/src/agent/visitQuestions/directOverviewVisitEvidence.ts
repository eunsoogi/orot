import { withOverviewRecordGuidance } from './overviewVisitRecordGuidance';
import {
  overviewVisitPeriodDays,
  type CaptureVisitPeriodEmpty,
} from './overviewVisitPeriodEmptyProof';
import {
  runMultiAgentWorkflow,
  validateEvidenceBatch,
  type EvidenceBatch,
  type EvidenceSearchTool,
  type MultiAgentInvocation,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { t } from '../../i18n';
import type { VisitQuestionWorkflowResult } from './workflowResults';
import { bindScopedAppReads } from '../../aiFeatures/integration/scopedAppReads';
import type { VisitQuestionTaskResult } from './taskContract';

type Owner = MultiAgentWorkflowOptions<VisitQuestionTaskResult>;
type Prepared =
  | { readonly status: 'ready'; readonly batch: EvidenceBatch }
  | { readonly status: 'empty' | 'cancelled' | 'stale' | 'unavailable' };

/** The explicit Overview button has one app-owned, bounded local read. Use
 * the stock Visit period tool and alias/revision proof, not a ranked text query. */
export async function prepareDirectOverviewVisitEvidence(
  owner: Owner,
  signal: AbortSignal,
): Promise<Prepared> {
  if (signal.aborted) return { status: 'cancelled' };
  const { execution } = owner;
  const tool = owner.tools.find(
    item =>
      item.id === 'local-health-context' &&
      item.sourceKind === 'personal_record' &&
      item.execution === 'local_read_only',
  );
  const input =
    tool?.parseInput({
      period: { mode: 'relative', days: overviewVisitPeriodDays },
      detail: 'summary',
    }) ??
    tool?.parseInput({ days: overviewVisitPeriodDays, detail: 'summary' });
  if (
    !tool ||
    !input ||
    !execution.allowedScope.sourceKinds.includes('personal_record')
  )
    return { status: 'unavailable' };
  const allowedScope = {
    ...execution.allowedScope,
    sourceKinds: ['personal_record'] as const,
  };
  const resultLimit = Math.min(5, execution.budget.maxEvidenceItems);
  if (resultLimit < 1) return { status: 'unavailable' };

  try {
    const batch = await tool.search({
      operationRunId: execution.operationRunId,
      operationKey: 'overview-visit-health-period',
      allowedScope,
      input,
      resultLimit,
      maxPayloadBytes: execution.budget.maxPayloadBytes,
      signal,
    });
    if (signal.aborted) return { status: 'cancelled' };
    if (
      'status' in batch ||
      validateEvidenceBatch(batch, allowedScope, execution.budget) ||
      batch.items.length > resultLimit ||
      !batch.coverage.length ||
      batch.coverage.some(row => row.unavailable)
    )
      return { status: 'unavailable' };
    if (!batch.items.length) {
      const clean =
        !batch.conflicts.length &&
        batch.coverage.some(row => row.sourceKind === 'personal_record') &&
        batch.coverage.every(
          row =>
            row.returnedCount === 0 &&
            !row.gaps.length &&
            !row.truncated &&
            !row.nextCursor,
        );
      return { status: clean ? 'empty' : 'unavailable' };
    }
    // Only positive source revisions can become initial evidence. No negative
    // observation survives this optional read or authorizes a global absence.
    if (!(await owner.revalidateEvidence(batch.items, signal)))
      return { status: signal.aborted ? 'cancelled' : 'stale' };
    return signal.aborted
      ? { status: 'cancelled' }
      : { status: 'ready', batch };
  } catch {
    return { status: signal.aborted ? 'cancelled' : 'unavailable' };
  }
}

/** A positive local-only seed augments the same provider's stock graph. */
export async function runVisitWithDirectEvidence(
  options: Owner,
  prefetch:
    | {
        readonly tools: readonly EvidenceSearchTool[];
        readonly capture?: CaptureVisitPeriodEmpty;
      }
    | undefined,
  invocation: MultiAgentInvocation,
) {
  const bound = { ...options, tools: bindScopedAppReads(options) };
  const fallback = async () =>
    ({
      kind: 'result',
      result: await runMultiAgentWorkflow(bound, invocation),
    }) as const;
  const initial = options.initialEvidence;
  if (
    !prefetch ||
    options.execution.remoteProcessing ||
    initial?.items.length ||
    initial?.coverage.length ||
    initial?.conflicts.length
  )
    return fallback();

  const signal = invocation.signal ?? new AbortController().signal;
  const seed = await prepareDirectOverviewVisitEvidence(
    {
      ...bound,
      tools: bindScopedAppReads({ ...options, tools: prefetch.tools }),
    },
    signal,
  );
  if (seed.status === 'cancelled' || signal.aborted)
    return { kind: 'early', early: { status: 'cancelled' } } as const;
  if (seed.status === 'stale') return { kind: 'stale' } as const;
  if (seed.status === 'empty' && prefetch.capture) {
    const capture = await prefetch.capture(signal).catch(() => undefined);
    let completedRead = false;
    let receivedEvidence = false;
    let readFailed = false;
    const result = await runMultiAgentWorkflow(bound, {
      ...invocation,
      onToolEvent(event) {
        if (event.status === 'completed') {
          completedRead ||= event.resultSummary?.referenceCount === 0;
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
      const valid = await (async () =>
        (await bound.revalidateEvidence([], signal)) &&
        !signal.aborted &&
        (await capture()))().catch(() => false);
      if (valid && !signal.aborted)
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
  if (seed.status !== 'ready') return fallback();
  return {
    kind: 'result' as const,
    result: await runMultiAgentWorkflow(
      {
        ...bound,
        initialEvidence: seed.batch,
        task: withOverviewRecordGuidance(bound.task, seed.batch),
      },
      invocation,
    ),
  };
}

export function staleVisitPrefetch(
  memoryStatus: Extract<
    VisitQuestionWorkflowResult,
    { status: 'ready' }
  >['memoryStatus'],
) {
  return {
    status: 'refresh_required',
    message: t('visitQuestions.workflowResults.failure.staleEvidence'),
    memoryStatus,
  } as const;
}

export function overviewVisitPrefetch(
  input: {
    readonly directOverview?: boolean;
    readonly prepared: {
      readonly overviewHealthContextTool?: EvidenceSearchTool;
      readonly captureOverviewEmptyPeriod?: CaptureVisitPeriodEmpty;
    };
  },
  buildTools: (
    tool: EvidenceSearchTool | undefined,
  ) => readonly EvidenceSearchTool[],
  remote: boolean,
) {
  if (!input.directOverview || remote) return undefined;
  return {
    tools: buildTools(input.prepared.overviewHealthContextTool),
    capture: input.prepared.captureOverviewEmptyPeriod,
  };
}
