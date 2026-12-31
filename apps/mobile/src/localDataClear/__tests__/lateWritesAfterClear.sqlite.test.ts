import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { createAgentMemory } from '@orot/agent-memory';
import { createRecordRepository } from '@orot/storage';
import {
  audioSourceRecord,
  hashA,
  sourceRecord,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { markedDeletedIds } from '../../../../../packages/storage/__tests__/markedDeletedIds';
import { transcriptSegment } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { removeAllLocalDataWithMemory } from '../../memory/removeAllLocalDataWithMemory';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { withAppDatabase } from '../testSupport/localDataClearFixture';

const installRecorder = mockNativeModulePerTest('RecordingModule');
const refusal = 'belongs to deleted local data';
const time = '2026-01-01T00:00:00Z';
const encounter = (id: string, sourceId: string) => ({
  id,
  effectiveAt: time,
  recordedAt: time,
  ingestedAt: time,
  provenance: { origin: 'derived' as const, sourceRecordIds: [sourceId] },
  reviewState: { status: 'unreviewed' as const },
  encounterKind: 'outpatient' as const,
  summary: 'Synthetic encounter.',
});
const embedder = {
  embed: async (texts: string[]) => texts.map(() => new Float32Array(16)),
};

test('work that began before a clear cannot bring a record back or cite one', () =>
  withAppDatabase(async ({ repository, database }) => {
    // A take that was stopped but not saved has no record to learn it from.
    installRecorder({
      getState: async () => ({ id: 'unsaved-take', status: 'completed' }),
    });
    const recording = await repository.sourceRecords.create(
      audioSourceRecord('synthetic-recording'),
    );
    const segment = transcriptSegment(recording.id);
    await repository.transcripts.append([segment]);
    await repository.put('encounter', encounter('visit', recording.id));

    await removeAllLocalDataWithMemory({ removeFiles: async () => [] });

    await expect(
      repository.sourceRecords.create(audioSourceRecord(recording.id)),
    ).rejects.toThrow(refusal);
    await expect(
      repository.sourceRecords.create(audioSourceRecord('unsaved-take')),
    ).rejects.toThrow(refusal);
    await expect(
      repository.put('encounter', encounter('visit', recording.id)),
    ).rejects.toThrow(refusal);
    await expect(
      repository.put('encounter', encounter('summary', recording.id)),
    ).rejects.toThrow(refusal);
    const memory = await createAgentMemory({
      embedder,
      storage: new SqlCipherAgentMemoryStorage(database),
    });
    await expect(
      memory.remember({
        memoryKey: 'stale-transcript-reference',
        text: 'Synthetic stale transcript memory.',
        kind: 'task_context',
        provenance: {
          sourceIds: [segment.transcriptId],
          reviewState: 'human_reviewed',
        },
      }),
    ).rejects.toThrow(refusal);
    await memory.close();
    for (const table of [
      'source_records',
      'encounters',
      'agent_memory_records',
    ])
      expect((await database.execute(`SELECT id FROM ${table}`)).rows).toEqual(
        [],
      );
  }));

test('new records are saved as usual, and nothing on disk names an old one', () =>
  withAppDatabase(async fixture => {
    const { repository } = fixture;
    await repository.sourceRecords.create(sourceRecord('document', hashA));
    await removeAllLocalDataWithMemory({ removeFiles: async () => [] });
    // The same file, chosen again, is a new document.
    await repository.sourceRecords.create(sourceRecord('document-2', hashA));
    await repository.put('encounter', encounter('visit', 'document-2'));

    fixture.reopen();
    const reopened = createRecordRepository(fixture.database);
    expect(await reopened.get('encounter', 'visit')).not.toBeNull();
    const { rows } = await fixture.database.execute(
      "SELECT name FROM sqlite_master WHERE name LIKE '%cleared_local%'",
    );
    expect(rows).toEqual([]);
    await expect(
      markedDeletedIds(fixture.database, ['document']),
    ).resolves.toEqual([]);
  }));
