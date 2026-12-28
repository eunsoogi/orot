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
import { saveConversationHealthHistory } from '../../storage/conversationHealthHistory';
import { setupHeardCallAnswers } from '../../storage/heardCallAnswerStore';
import { createOrdinaryConversationMemoryEnrollmentStore } from '../../storage/ordinaryConversationMemoryEnrollment';
import { saveOrdinaryConversationMemoryNote } from '../../storage/ordinaryConversationMemoryNote';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { date } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  enqueueExistingHistoryMemories,
  processStatementMemoryJobs,
} from '../userStatementMemoryProcessing';
import { seedSavedReports } from './savedReportLinks';
import { savedMemoryWords as words } from './savedMemoryWords';
import { savedVisitQuestionFixture } from './savedVisitQuestionFixture';

const live = () => true;
const lease = { id: 'selected', version: 0 };
const signal = new AbortController().signal;

/** Every item the Memory screen can list, written by the app's own writers
 * into one synthetic database. `saveHistory` and then `saveLinks` run apart,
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
    question: string,
    localOnly: boolean,
  ) => {
    await ask(id, question);
    await saveConversationHealthHistory(
      database,
      {
        requestId: id,
        sessionId: lease.id,
        sessionVersion: lease.version,
        question,
        ...(localOnly && { localOnly }),
      },
      signal,
    );
  };

  await sayHistory('remember', '기억해 줘: ' + words.rememberedStatement, true);
  await f.save('statement', { question: words.statement });
  for (const [requestId, scope, question] of [
    ['reply-note', 'reply-preferences', words.replyPreference],
    ['routine-note', 'authored-routine', words.routine],
    ['routine-and-statement', 'authored-routine', words.routineAndStatement],
  ] as const) {
    await f.save(requestId, { question });
    const enrollment = createOrdinaryConversationMemoryEnrollmentStore(
      database,
      scope,
    );
    const deviceEpoch = 'a'.repeat(64);
    const receipt = await enrollment.replace(
      await enrollment.read(),
      deviceEpoch,
      live,
    );
    expect(
      await saveOrdinaryConversationMemoryNote(
        {
          database,
          scope,
          deviceEpoch,
          generation: receipt!.generation,
          isCurrent: live,
        },
        {
          requestId,
          sessionId: lease.id,
          sessionVersion: lease.version,
          question,
          createdAt: date,
        },
        true,
        live,
      ),
    ).toBe(true);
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
        '과거 건강 기록으로 저장해 줘: ' + words.confirmedHistory,
        false,
      );
      // The two steps of the app's own background job.
      await enqueueExistingHistoryMemories(database);
      expect(await processStatementMemoryJobs(database, memory)).toEqual({
        failed: 0,
      });
      await memory.close();
    },
    saveLinks: await seedSavedReports({ ...f, storage }, database),
    close: f.close,
  };
}
