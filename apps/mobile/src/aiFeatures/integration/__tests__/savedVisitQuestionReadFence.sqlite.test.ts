import type { TranscriptEvidenceSegment } from '@orot/domain';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { audioSourceRecord } from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { visitHealthFixture } from '../../../agent/visitQuestions/testing/healthContextFixture';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { commitHealthKitChanges } from '../../../healthkit/commitHealthKitChanges';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { bindTranscriptCorrectionVisibility } from '../../../storage/transcriptCorrectionVisibility';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { question } from '../testSupport/savedVisitQuestionsTestSupport';

/** Synthetic transcript segment of one recording. */
function segment(recordingSourceId: string): TranscriptEvidenceSegment {
  const transcriptId = `${recordingSourceId}:segment:0`;
  return {
    id: `${transcriptId}:r1`,
    transcriptId,
    recordingSourceId,
    segmentOrdinal: 0,
    revision: 1,
    text: '합성 전사 문장이에요.',
    language: 'ko-KR',
    recordingDurationMs: 5000,
    audioRange: { startMs: 250, endMs: 1800 },
    effectiveAt: '2026-10-05T10:00:00.250Z',
    recordedAt: '2026-10-05T10:01:00.000Z',
    ingestedAt: '2026-10-05T10:01:00.000Z',
    provenance: {
      origin: 'derived',
      sourceRecordIds: [recordingSourceId],
      source: {
        system: 'Apple Speech',
        sourceIdentifier: 'dictation_transcriber',
        sourceVersion: 'synthetic',
      },
    },
    reviewState: { status: 'unreviewed' },
  };
}

test('a transcript correction committed during a saved read withdraws the question it invalidated', async () => {
  const opened = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(opened.database);
    const guarded = guardedNativeDatabase(opened.database);
    const records = bindTranscriptCorrectionVisibility(
      createRecordRepository(guarded),
      guarded,
    );
    const audio = audioSourceRecord('synthetic-audio');
    await records.sourceRecords.create(audio);
    const cited = segment(audio.id);
    await records.transcripts.append([cited]);
    await records.put('visit_question', question('q', 'a', 1, [], cited.id));
    let correct = true;
    const result = await loadSavedVisitQuestionState({
      appointmentId: 'a',
      registry: new LocalEvidenceReferenceRegistry(),
      sourceReader: createLocalHealthEvidenceRepository(opened.database),
      records: {
        ...records,
        transcripts: {
          ...records.transcripts,
          // The correction commits right after the invalidations were read.
          listStaleArtifacts: async id => {
            const before = await records.transcripts.listStaleArtifacts(id);
            if (correct) {
              correct = false;
              await records.transcripts.correct(
                cited.id,
                '합성 정정 문장이에요.',
                '2026-10-06T10:00:00Z',
              );
            }
            return before;
          },
        },
      },
    });
    expect(result).toMatchObject({
      status: 'error',
      failureReason: 'stale_artifact',
    });
  } finally {
    opened.close();
  }
});

test.each([
  ['an unrelated', 'ready'],
  ['a cited', 'not ready'],
] as const)(
  'a saved read that %s HealthKit deletion overlaps is %s',
  async (name, outcome) => {
    const f = await visitHealthFixture();
    try {
      await f.save();
      const unrelated = 'synthetic-unrelated';
      await f.records.put('health_observation', {
        ...f.observation,
        id: unrelated,
        effectiveAt: '2012-01-01T00:00:00Z',
      });
      let first = true;
      const result = await loadSavedVisitQuestionState({
        appointmentId: f.prepared.appointment.id,
        registry: new LocalEvidenceReferenceRegistry(),
        sourceReader: createLocalHealthEvidenceRepository(f.database),
        readHealthContext: f.read,
        records: {
          ...f.records,
          list: async kind => {
            const rows = await f.records.list(kind);
            if (kind === 'visit_question' && first) {
              first = false;
              const id = name === 'a cited' ? f.observation.id : unrelated;
              await commitHealthKitChanges(f.records, async writer =>
                Number(await writer.delete('health_observation', id)),
              );
            }
            return rows;
          },
        },
      });
      expect(result.status === 'ready' ? 'ready' : 'not ready').toBe(outcome);
    } finally {
      f.close();
    }
  },
);
