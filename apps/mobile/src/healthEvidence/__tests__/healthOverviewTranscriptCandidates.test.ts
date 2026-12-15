import { createRecordRepository, runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../testSupport/localEvidenceTestSupport';
import { readEvidenceCandidates } from '../evidenceCandidates';
import { HEALTH_OVERVIEW_KINDS } from '../healthOverviewScope';

const at = '2026-10-18T00:00:00.000Z';
const metadata = {
  effectiveAt: at,
  ingestedAt: at,
  recordedAt: at,
  reviewState: { status: 'unreviewed' as const },
};

async function withTranscript(
  work: (
    database: ReturnType<typeof createHealthEvidenceTestDatabase>['database'],
  ) => Promise<void>,
) {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    const repository = createRecordRepository(database);
    await repository.put('source_record', {
      ...metadata,
      id: 'recording',
      sourceKind: 'audio_recording',
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
    });
    await repository.transcripts.append([
      {
        ...metadata,
        id: 'transcript:r1',
        transcriptId: 'transcript',
        recordingSourceId: 'recording',
        segmentOrdinal: 0,
        revision: 1,
        text: 'Synthetic spoken headache note',
        language: 'en-US',
        recordingDurationMs: 60_000,
        audioRange: { startMs: 0, endMs: 4_000 },
        provenance: {
          origin: 'derived',
          sourceRecordIds: ['recording'],
          source: {
            system: 'fixture',
            sourceIdentifier: 'engine',
            sourceVersion: '1',
          },
        },
      },
    ]);
    await repository.put('symptom_entry', {
      ...metadata,
      id: 'symptom',
      status: 'active',
      description: 'Synthetic symptom',
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
    });
    await work(database);
  } finally {
    close();
  }
}

test('the common overview set includes recording transcripts', async () => {
  expect(HEALTH_OVERVIEW_KINDS.has('transcript_segment')).toBe(true);
  await withTranscript(async database => {
    const selected = await readEvidenceCandidates(database, '', undefined, {
      selection: 'health_overview',
    } as never);
    expect(selected.candidates.map(entry => entry.record.id)).toEqual(
      expect.arrayContaining(['transcript:r1', 'symptom']),
    );
  });
});

// Disease Possibility has no overview view; its ordinary query search is the
// path that reads transcripts.
test('ordinary query search keeps reading recording transcripts', async () => {
  await withTranscript(async database => {
    const selected = await readEvidenceCandidates(database, 'headache');
    expect(selected.candidates.map(entry => entry.record.id)).toContain(
      'transcript:r1',
    );
  });
});
