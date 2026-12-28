import {
  deferEvidenceAdapter,
  observeUntilAbort,
  type EvidenceSearchTool,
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

/** Certifies an empty 30-day health period on device without dispatching any
 * model request or consent prompt. Returns undefined if the snapshot changes
 * so the caller falls back to the ordinary workflow. */
export async function runCheckedEmptyOverviewVisit(
  owner: Owner,
  captureEmpty: CaptureVisitPeriodEmpty,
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
  if (!capture) return undefined;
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
  return undefined;
}
