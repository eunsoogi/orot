import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import type { SavedRecordSummarySource } from '../../diseaseHypotheses/savedSummaries';
import { reference } from '../../diseaseHypotheses/testSupport/taskTestSupport';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { openFinalSaveSqlite } from './finalSaveSqlite';

export async function setupFinalSaveEvidence(
  owned = true,
  aliases = 8,
  count = 1,
) {
  const host = openFinalSaveSqlite(owned);
  const { database } = host;
  try {
    await prepareBorrowedDatabase(database);
    const records = createRecordRepository(database);
    const selected: SavedRecordSummarySource['records'][number][] = [];
    for (let index = 0; index < count; index++) {
      const row = healthObservation(
        'synthetic-health-' + index,
        'heart_rate',
        '2026-10-01T00:00:00Z',
      );
      await records.put('health_observation', row);
      selected.push({
        kind: 'health_observation' as const,
        id: row.id,
        revision: fingerprint(row),
      });
    }
    const artifact = {
      id: 'synthetic-turn',
      sessionId: 'synthetic-session',
      createdAt: '2026-10-05T00:00:00.000Z',
      providerId: 'synthetic',
      modelId: 'synthetic',
      status: 'complete' as const,
      question: 'Synthetic question',
      answer: 'Synthetic answer',
      sources: Array.from({ length: aliases }, (_, index) => ({
        reference: {
          ...reference,
          sourceId: 'synthetic-source-' + index,
          evidenceId: 'synthetic-reference-' + index,
        },
        records: selected,
      })),
    };
    const store = createConversationArtifactStorage(database);
    await store.createSession(
      artifact.sessionId,
      await store.currentGeneration(),
    );
    await store.startRequest({
      id: artifact.id,
      sessionId: artifact.sessionId,
      sessionVersion: 0,
      question: artifact.question,
      createdAt: artifact.createdAt,
    });
    const assertRolledBack = async () => {
      const read = async (table: string) =>
        (await database.execute('SELECT 1 FROM ' + table)).rows;
      expect(await read('conversation_artifacts')).toEqual([]);
      expect(await read('conversation_artifact_sources')).toEqual([]);
      expect(await read('conversation_completions')).toEqual([]);
      expect(
        (await database.execute('SELECT status FROM conversation_requests'))
          .rows,
      ).toEqual([{ status: 'active' }]);
    };
    return { ...host, artifact, store, assertRolledBack };
  } catch (error) {
    host.close();
    throw error;
  }
}
