import { reportOutputLengthProvider } from '../../providers/reportOutputLengthProvider';
import { admitDirectVisitToolSeed } from './directVisitToolSeed';
import { ownedDirectOverviewVisitTask } from './ownedDirectOverviewVisitTask';
import { hasOnlyPassiveVisitDiscovery } from './overviewVisitPrefetch';
export { overviewVisitPrefetch } from './overviewVisitPrefetch';
import {
  overviewVisitPeriodDays,
  type CaptureVisitPeriodEmpty,
} from './overviewVisitPeriodEmptyProof';
import {
  deferEvidenceAdapter,
  observeUntilAbort,
  runMultiAgentWorkflow,
  validateEvidenceBatch,
  type EvidenceBatch,
  type EvidenceSearchTool,
  type MultiAgentInvocation,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { t } from '../../i18n';
import type { VisitQuestionWorkflowResult } from './workflowResults';
import {
  bindScopedAppReads,
  bindScopedAppReadsWithResults,
} from '../../aiFeatures/integration/scopedAppReads';
import type { VisitQuestionTaskResult } from './taskContract';
import {
  overviewLocalPeriodTool,
  runCheckedEmptyOverviewVisit,
} from './overviewVisitCheckedEmpty';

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
  const tool = overviewLocalPeriodTool(owner.tools);
  const input =
    tool?.parseInput({
      period: { mode: 'relative', days: overviewVisitPeriodDays },
      detail: 'summary',
    }) ??
    tool?.parseInput({ days: overviewVisitPeriodDays, detail: 'summary' });
  if (
    !tool ||
    !input ||
    execution.consentScope?.purpose !== 'visit_questions' ||
    !execution.consentScope.dataCategories.includes('health_records') ||
    !execution.allowedScope.sourceKinds.includes('personal_record') ||
    execution.allowedScope.sourceIds !== undefined ||
    execution.allowedScope.timeRange !== undefined
  )
    return { status: 'unavailable' };
  const allowedScope = {
    ...execution.allowedScope,
    sourceKinds: ['personal_record'] as const,
  };
  const resultLimit = Math.min(5, execution.budget.maxEvidenceItems);
  if (resultLimit < 1) return { status: 'unavailable' };

  try {
    // This app-owned read happens before the graph installs its abort boundary.
    const read = await observeUntilAbort(
      deferEvidenceAdapter(signal, () =>
        tool.search({
          operationRunId: execution.operationRunId,
          operationKey: 'overview-visit-health-period',
          allowedScope,
          input,
          resultLimit,
          maxPayloadBytes: execution.budget.maxPayloadBytes,
          executionLimits: execution.budget.executionLimits,
          signal,
        }),
      ),
      signal,
    );
    if (signal.aborted || read.kind === 'cancelled')
      return { status: 'cancelled' };
    if (read.kind !== 'value') return { status: 'unavailable' };
    const batch = read.value;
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
    const proof = await observeUntilAbort(
      deferEvidenceAdapter(signal, () =>
        owner.revalidateEvidence(batch.items, signal),
      ),
      signal,
    );
    if (signal.aborted || proof.kind === 'cancelled')
      return { status: 'cancelled' };
    if (proof.kind !== 'value') return { status: 'unavailable' };
    return proof.value ? { status: 'ready', batch } : { status: 'stale' };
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
  const reads = bindScopedAppReadsWithResults(options);
  const bound = {
    ...options,
    provider: reportOutputLengthProvider(
      options.provider,
      options.execution.remoteProcessing === true,
    ),
    tools: reads.tools,
    declaredResultTools: reads.declaredResultTools,
  };
  const fallback = async () =>
    ({
      kind: 'result',
      result: await runMultiAgentWorkflow(bound, invocation),
    }) as const;
  const initial = options.initialEvidence;
  if (
    !prefetch ||
    initial?.items.length ||
    initial?.coverage.length ||
    initial?.conflicts.length
  )
    return fallback();

  const signal = invocation.signal ?? new AbortController().signal;
  const canonicalTools = bindScopedAppReads({
    ...options,
    tools: prefetch.tools,
  });
  const seed = await prepareDirectOverviewVisitEvidence(
    { ...bound, tools: canonicalTools },
    signal,
  );
  if (seed.status === 'cancelled' || signal.aborted)
    return { kind: 'early', early: { status: 'cancelled' } } as const;
  if (seed.status === 'stale') return { kind: 'stale' } as const;
  const onlyPassiveDiscovery = hasOnlyPassiveVisitDiscovery(prefetch);
  if (
    seed.status === 'empty' &&
    prefetch.capture &&
    onlyPassiveDiscovery &&
    !options.execution.consentScope?.dataCategories.includes('meal_records')
  ) {
    const empty = await runCheckedEmptyOverviewVisit(
      bound,
      prefetch.capture,
      signal,
    );
    if (empty) return empty;
    return fallback();
  }
  if (seed.status !== 'ready') return fallback();
  admitDirectVisitToolSeed(options.tools, seed.batch.items);
  return {
    kind: 'result' as const,
    result: await runMultiAgentWorkflow(
      {
        ...bound,
        initialEvidence: seed.batch,
        task: ownedDirectOverviewVisitTask(
          // Keep the wrapped provider reference matching bound.provider while
          // retaining options.tools for the directVisitToolSeed WeakMap.
          { ...options, provider: bound.provider },
          seed.batch,
          signal,
          invocation.resumeFrom !== undefined,
          onlyPassiveDiscovery,
        ),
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
