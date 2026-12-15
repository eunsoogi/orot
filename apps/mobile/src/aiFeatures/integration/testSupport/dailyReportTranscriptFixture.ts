// Synthetic recording, transcript and Daily Summary service over an in-memory
// SQLite database for the recording transcript tests. Synthetic data only.
import { openMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import {
  HealthObservationSchema,
  type SourceRecord,
  type TranscriptEvidenceSegment,
} from '@orot/domain';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportService } from '../dailyReportService';
import type { SelectedAiResolution } from '../provider';

const NOW = '2035-01-01T12:00:00Z';
export const SPOKEN = '합성 전사: 아침 약을 먹고 산책했어요';
export const heartRate = HealthObservationSchema.parse({
  id: 'synthetic-heart-rate',
  effectiveAt: '2035-01-01T01:00:00Z',
  recordedAt: '2035-01-01T01:00:00Z',
  ingestedAt: '2035-01-01T01:00:00Z',
  provenance: { origin: 'user_reported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
  observationKind: 'measurement',
  concept: 'heart_rate',
  value: { kind: 'quantity', amount: 72, unit: 'count/min' },
});

type Recording = SourceRecord & { effectiveAt: string };

export function recording(id: string, startedAt: string): Recording {
  return {
    id,
    sourceKind: 'audio_recording',
    effectiveAt: startedAt,
    recordedAt: startedAt,
    ingestedAt: startedAt,
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    title: 'synthetic-recording',
  };
}

/** The shape the on-device transcription service stores (first revision). */
export function segment(
  source: Recording,
  text = SPOKEN,
): TranscriptEvidenceSegment {
  const transcriptId = `${source.id}:segment:0`;
  return {
    id: `${transcriptId}:r1`,
    transcriptId,
    recordingSourceId: source.id,
    segmentOrdinal: 0,
    revision: 1,
    text,
    language: 'ko-KR',
    recordingDurationMs: 5000,
    audioRange: { startMs: 1000, endMs: 4000 },
    effectiveAt: new Date(Date.parse(source.effectiveAt) + 1000).toISOString(),
    recordedAt: source.ingestedAt,
    ingestedAt: source.ingestedAt,
    provenance: {
      origin: 'derived',
      sourceRecordIds: [source.id],
      source: {
        system: 'Apple Speech',
        sourceIdentifier: 'synthetic_transcriber',
        sourceVersion: 'synthetic',
      },
    },
    reviewState: { status: 'unreviewed' },
  };
}

function selected() {
  const provider = new InMemoryFakeLanguageModelProvider({
    capabilities: { streaming: false },
    response: {
      text: '{"indexes":[0]}',
      toolCalls: [],
      finishReason: 'complete',
    },
  });
  const selection: SelectedAiResolution = {
    status: 'ready',
    provider,
    modelId: 'synthetic',
    recipient: 'test recipient',
    remoteProcessing: false,
    selection: { providerId: provider.id, modelId: 'synthetic' },
    option: {
      provider,
      modelId: 'synthetic',
      displayName: 'synthetic',
      privacyBoundary: 'on-device',
      availability: { status: 'available' },
    },
  };
  return { selection, provider };
}

async function open() {
  const connection = await openMigratedConnection(
    openSqliteTestDatabase(':memory:'),
  );

  const repository = createRecordRepository(connection.database);
  await repository.put('health_observation', heartRate);
  const { selection, provider } = selected();
  const generate = provider.generate.bind(provider);
  let requests: unknown[] = [];
  provider.generate = async (request: Parameters<typeof generate>[0]) => {
    requests.push(request);
    return generate(request);
  };
  let runs = 0;
  const service = createDailyReportService({
    database: connection.database,
    consent: { authorize: async () => 'authorized' },
    now: () => NOW,
    createRunId: () => `synthetic-run-${++runs}`,
    resolveSelected: async () => selection,
  });
  const run = async (
    mode: Parameters<typeof service>[0]['mode'] = { kind: 'reuse_or_generate' },
    sourceIds?: string[],
  ) => {
    requests = [];
    const result = await service({
      timeZone: 'UTC',
      scope: sourceIds ? { sourceIds } : {},
      mode,
      signal: new AbortController().signal,
    });
    const coverage =
      'context' in result
        ? result.context.sourceSnapshot.coverage.find(
            item => item.source === 'recording_transcript',
          )
        : undefined;
    return { result, input: JSON.stringify(requests), coverage };
  };
  return { connection, repository, run };
}

export async function withDatabase(
  work: (opened: Awaited<ReturnType<typeof open>>) => Promise<void>,
) {
  const opened = await open();
  try {
    await work(opened);
  } finally {
    opened.connection.close();
  }
}
