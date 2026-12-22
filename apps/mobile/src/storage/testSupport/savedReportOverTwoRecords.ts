import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import type { setup } from './conversationHistoryDisplayFixture';
import { savedAnswer } from './savedReportsOverOneRecord';

export const otherRecord = {
  ...healthObservation('other-record', 'heart_rate', '2026-10-02T01:00:00Z'),
  ingestedAt: '2026-10-02T01:00:00Z',
};

type Fixture = Awaited<ReturnType<typeof setup>>;

/** Save the second record and return it as a source that a result can cite. */
export async function saveOtherRecord(f: Fixture) {
  await f.repository.put('health_observation', otherRecord);
  const revision = fingerprint(otherRecord);
  return {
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
}

/** One more answer, which cites the fixture's record and a second one. */
export async function saveReportOverTwoRecords(f: Fixture) {
  const kept = await saveOtherRecord(f);
  await f.save('two-records', {
    answer: savedAnswer,
    entryIntent: 'possibilities',
    sources: [f.personal, kept],
    citations: [f.personal.reference, kept.reference],
  });
}
