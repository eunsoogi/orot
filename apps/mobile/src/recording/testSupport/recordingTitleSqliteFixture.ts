import type { LanguageModelProvider } from '@orot/model-runtime';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import {
  original,
  source,
} from '../../transcription/testSupport/transcriptEvidenceServiceFixtures';

/** Seeds an in-memory SQLite database with one audio recording and 4 transcript segments. */
export async function seedRecordingTitleDatabase() {
  const connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  const repo = createRecordRepository(connection.database);
  await repo.put('source_record', source);
  const rows = Array.from({ length: 4 }, (_, i) => ({
    ...original,
    id: `${source.id}:segment:${i}:r1`,
    transcriptId: `${source.id}:segment:${i}`,
    segmentOrdinal: i,
    audioRange: { startMs: 100 * i, endMs: 100 * (i + 1) },
    effectiveAt: new Date(
      Date.parse(original.effectiveAt) + 100 * i,
    ).toISOString(),
    text: 'Synthetic topic ' + i,
  }));
  await repo.transcripts.append(rows);
  return { connection, repo, rows };
}

/** Builds a ready remote SelectedAiResolution for title generation SQLite tests. */
export function buildRemoteTitleResolution(
  providerId: string,
  modelId: string,
  recipient: string,
  generate: LanguageModelProvider['generate'],
): Extract<SelectedAiResolution, { status: 'ready' }> {
  const provider = { ...apple.provider, id: providerId, generate };
  return {
    status: 'ready',
    selection: { providerId, modelId },
    recipient,
    modelId,
    provider,
    option: {
      ...apple,
      provider,
      modelId,
      recipient,
      privacyBoundary: 'selected-context-remote',
    },
    remoteProcessing: true,
  };
}
