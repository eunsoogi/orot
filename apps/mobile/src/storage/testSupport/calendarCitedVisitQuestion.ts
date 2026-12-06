import { VisitQuestionCreateSchema } from '@orot/domain';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import type { DailyReportLookup } from '../dailyReportStorageTypes';

/** A synthetic reviewed visit question that cites this saved daily report,
 * as the generated-summary source the product stores. */
export function visitQuestionCiting(
  saved: Extract<DailyReportLookup, { status: 'saved' }>,
) {
  return VisitQuestionCreateSchema.parse({
    id: 'synthetic-visit-question',
    effectiveAt: '2035-01-02T12:00:00Z',
    ingestedAt: '2035-01-01T12:01:00Z',
    recordedAt: '2035-01-01T12:01:00Z',
    provenance: {
      origin: 'derived',
      sourceRecordIds: ['synthetic-appointment'],
    },
    reviewState: {
      status: 'reviewed',
      reviewerId: 'local-user',
      reviewedAt: '2035-01-01T12:01:00Z',
    },
    appointmentId: 'synthetic-appointment',
    questionText: 'Synthetic Calendar-derived question',
    rationale: 'Synthetic derived text',
    priority: 'routine',
    position: 1,
    evidenceSpanIds: [],
    generatedArtifactSources: [
      {
        kind: 'generated_summary',
        type: 'daily_report',
        id: saved.runId,
        revision: fingerprint({
          runId: saved.runId,
          revision: saved.revision,
          context: saved.context,
          report: saved.report,
          lineage: saved.lineage,
        }),
      },
    ],
  });
}
