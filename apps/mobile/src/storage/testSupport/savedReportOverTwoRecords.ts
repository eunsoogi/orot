import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import type { setup } from './conversationHistoryDisplayFixture';
import { savedAnswer } from './savedReportsOverOneRecord';

export const otherRecord = {
  ...healthObservation('other-record', 'heart_rate', '2026-10-02T01:00:00Z'),
  ingestedAt: '2026-10-02T01:00:00Z',
};

/** One more answer, which cites the fixture's record and a second one. */
export async function saveReportOverTwoRecords(
  f: Awaited<ReturnType<typeof setup>>,
) {
  await f.repository.put('health_observation', otherRecord);
  const revision = fingerprint(otherRecord);
  const kept = {
    reference: {
      ...f.personal.reference,
      sourceId: otherRecord.id,
      evidenceId: otherRecord.id,
      sourceRevision: revision,
      evidenceRevision: revision,
    },
    records: [
      { kind: 'health_observation' as const, id: otherRecord.id, revision },
    ],
  };
  await f.save('two-records', {
    answer: savedAnswer,
    entryIntent: 'possibilities',
    sources: [f.personal, kept],
    citations: [f.personal.reference, kept.reference],
  });
}
