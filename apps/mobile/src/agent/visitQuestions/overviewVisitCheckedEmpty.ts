import {
  deferEvidenceAdapter,
  observeUntilAbort,
  type EvidenceSearchTool,
} from '@orot/agent-runtime';
import { t } from '../../i18n';
import type { ReadVisitPeriodEmpty } from './overviewVisitPeriodEmpty';

export function overviewLocalPeriodTool(tools: readonly EvidenceSearchTool[]) {
  return tools.find(
    item =>
      item.id === 'local-health-context' &&
      item.sourceKind === 'personal_record' &&
      item.execution === 'local_read_only',
  );
}

/** Certifies an empty 30-day health period on device without dispatching any
 * model request or consent prompt. Returns undefined for a period that is not
 * known to be empty, so the caller falls back to the ordinary workflow. */
export async function runCheckedEmptyOverviewVisit(
  readEmpty: ReadVisitPeriodEmpty,
  signal: AbortSignal,
) {
  const read = await observeUntilAbort(
    deferEvidenceAdapter(signal, () => readEmpty(signal)),
    signal,
  );
  if (signal.aborted || read.kind === 'cancelled')
    return { kind: 'early', early: { status: 'cancelled' } } as const;
  if (read.kind === 'value' && read.value)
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
