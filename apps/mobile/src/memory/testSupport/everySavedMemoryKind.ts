import { createAgentMemory } from '@orot/agent-memory';
import {
  createManualHistoryRepository,
  createRecordRepository,
} from '@orot/storage';
import {
  input as reviewedQuestions,
  evidenceSpan,
  repository as emptyRecords,
  sourceRecord,
} from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { saveReviewedVisitQuestions } from '../../agent/visitQuestions/persistence';
import { settledTestConnection } from '../../assistantAppearance/testSupport/settledTestConnection';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { earlierConversationNote } from '../../storage/testSupport/earlierConversationNote';
import { setupHeardCallAnswers } from '../../storage/heardCallAnswerStore';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { date } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { enqueueExistingHistoryMemories } from '../userStatementMemoryProcessing';
import { processAsEarlier } from './earlierStatementCopies';
import { seedSavedReports } from './savedReportLinks';
import { savedMemoryWords as words } from './savedMemoryWords';
import { savedVisitQuestionFixture } from './savedVisitQuestionFixture';

const lease = { id: 'selected', version: 0 };

/** Every item the Memory screen can list, in one synthetic database,
 * with the notes that earlier versions of the app saved. `saveHistory` and then `saveLinks` run apart,
 * so a test can read the same data before and after each. The calling test
 * must mock the calendar bridge. */
export async function everySavedMemoryKind() {
  const f = await savedVisitQuestionFixture();
  const settled = settledTestConnection(f.db);
  const database = guardedNativeDatabase(
    settled,
    undefined,
    settled.transactionWithSettlement,
  );
  await database.transaction(setupHeardCallAnswers);
  const storage = createConversationArtifactStorage(
    database,
    owner => owner === database,
  );
  const history = createManualHistoryRepository(database);
  const memory = await createAgentMemory({
    storage: new SqlCipherAgentMemoryStorage(database),
    embedder: {
      embed: async texts => texts.map(() => Float32Array.of(1, 0)),
    },
  });
  const ask = (id: string, question: string) =>
    storage.startRequest({
      id,
      question,
      sessionId: lease.id,
      sessionVersion: lease.version,
      createdAt: date,
    });

  const sayHistory = async (
    id: string,
    request: string,
    text: string,
    kind: 'remembered' | 'record',
  ) => {
    await ask(id, `${request}: ${text}`);
    await earlierConversationNote(database, {
      requestId: id,
      sessionId: lease.id,
      text,
      kind,
    });
  };

  await sayHistory(
    'remember',
    '기억해 줘',
    words.rememberedStatement,
    'remembered',
  );
  await f.save('statement', { question: words.statement });
  for (const [requestId, text] of [
    ['reply-note', words.replyPreference],
    ['routine-note', words.routine],
    ['routine-and-statement', words.routineAndStatement],
  ] as const) {
    await f.save(requestId, { question: text });
    await earlierConversationNote(database, {
      requestId,
      sessionId: lease.id,
      text,
      kind: 'automatic',
      recordedAt: date,
    });
  }

  const records = createRecordRepository(database);
  await records.put('source_record', sourceRecord as never);
  await records.put('evidence_span', evidenceSpan as never);
  expect(
    await saveReviewedVisitQuestions({
      ...reviewedQuestions(emptyRecords(), { memory }),
      repository: records,
    }),
  ).toMatchObject({ memoryStatus: 'saved' });
  await memory.remember({
    memoryKey: 'synthetic-unverifiable-review',
    text: words.unavailable,
    kind: 'reviewed_interaction',
    provenance: {
      sourceIds: ['synthetic-older-review'],
      reviewState: 'human_reviewed',
    },
  });
  // The writer refuses a review whose health period it cannot prove. Only a
  // row restored from an older backup looks like this.
  await database.execute(
    'UPDATE agent_memory_records SET record_json = replace(record_json, ?, ?)',
    ['synthetic-older-review', 'health-period-version-synthetic'],
  );

  return {
    database,
    storage,
    async saveHistory() {
      await history.create({
        kind: 'diagnosis_history',
        title: words.typedHistory,
        details: 'Synthetic typed details',
        effectiveDate: { status: 'unknown' },
      });
      await sayHistory(
        'history',
        '과거 건강 기록으로 저장해 줘',
        words.confirmedHistory,
        'record',
      );
      // The two steps of the app's own background job.
      await enqueueExistingHistoryMemories(database);
      expect(await processAsEarlier(database, memory)).toEqual({
        failed: 0,
      });
      await memory.close();
    },
    saveLinks: await seedSavedReports({ ...f, storage }, database),
    close: f.close,
  };
}
