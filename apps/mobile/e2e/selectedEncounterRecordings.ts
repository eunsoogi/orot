import type { TranscriptEvidenceSegment } from '@orot/domain';
import type { RecordRepository } from '@orot/storage';
import {
  seedSyntheticEncounter,
  syntheticEncounterProvenance,
} from '../src/agent/encounter/syntheticFixture';

const terminal = '합성약을 논의하고 추적 방문을 계획해요.';

export async function seedSelectedEncounterDetails(
  repository: RecordRepository,
  base: string,
) {
  for (const count of [9, 65]) {
    const sourceId = `${base}:${count}`;
    const time = new Date().toISOString();
    const metadata = {
      effectiveAt: time,
      recordedAt: time,
      ingestedAt: time,
      reviewState: { status: 'unreviewed' as const },
    };
    await repository.put('source_record', {
      ...metadata,
      id: sourceId,
      sourceKind: 'audio_recording',
      recordingDurationMs: 3000,
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
    });
    await repository.transcripts.append(
      Array.from({ length: count }, (_, ordinal): TranscriptEvidenceSegment => {
        const transcriptId = `${sourceId}:segment:${ordinal}`;
        return {
          ...metadata,
          id: transcriptId + ':r1',
          transcriptId,
          recordingSourceId: sourceId,
          segmentOrdinal: ordinal,
          revision: 1,
          text: `합성 전사 ${ordinal + 1}.`,
          language: 'ko',
          recordingDurationMs: 3000,
          audioRange: { startMs: ordinal * 40, endMs: (ordinal + 1) * 40 },
          provenance: syntheticEncounterProvenance(sourceId),
        };
      }),
    );
    await repository.transcripts.correct(
      `${sourceId}:segment:${count - 1}:r1`,
      terminal,
      new Date().toISOString(),
    );
  }
}

export async function seedSelectedEncounterDispatch(
  repository: RecordRepository,
  sourceId: string,
) {
  const time = new Date().toISOString();
  // Nine segments give Stop and revocation a recording that spans two pages.
  await seedSyntheticEncounter(
    repository,
    sourceId,
    time,
    Array.from({ length: 8 }, (_, index): TranscriptEvidenceSegment => {
      const segmentOrdinal = index + 1;
      const transcriptId = `${sourceId}:tail:${segmentOrdinal}`;
      return {
        id: transcriptId + ':r1',
        transcriptId,
        recordingSourceId: sourceId,
        segmentOrdinal,
        revision: 1,
        text: '합성 경과를 확인했어요.',
        language: 'ko',
        recordingDurationMs: 3000,
        audioRange: {
          startMs: segmentOrdinal * 200,
          endMs: (segmentOrdinal + 1) * 200,
        },
        effectiveAt: time,
        recordedAt: time,
        ingestedAt: time,
        reviewState: { status: 'unreviewed' },
        provenance: syntheticEncounterProvenance(sourceId),
      };
    }),
  );
}
