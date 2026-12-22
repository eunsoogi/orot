import { createAgentMemory } from '@orot/agent-memory';
import {
  createRecordRepository,
  createVisitQuestionRecordRepository,
  readVisitQuestionRevision,
} from '@orot/storage';
import { VisitQuestionCreateSchema } from '@orot/domain';
import { audioSourceRecord } from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { installPreviousVisitDeletionTriggers } from '../../../../../../packages/storage/__tests__/previousVisitDeletionTriggers';
import {
  appointment,
  now,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { removeLocalSourceWithMemory } from '../../../memory/removeSourceWithMemory';
import { createLocalE5RagService } from '../../../rag/localE5RagService';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../../storage/secureDatabase';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import {
  evidenceSpan,
  question,
  sourceRecord,
} from './savedVisitQuestionsTestSupport';

export const removedSourceId = 'synthetic-removed-source';
export const keptSourceId = 'synthetic-kept-source';
export const savedAnswer = '합성 답변이에요.';
export type DeletedSourceKind = 'document' | 'recording';

/** One synthetic reviewed list in a file database. The first question cites
 * the source that the caller deletes, the second one another document, and the
 * person answered the first. Every handle follows a reopened database. */
export function withVisitListOverSource(
  kind: DeletedSourceKind,
  run: (f: Awaited<ReturnType<typeof seed>>) => Promise<void>,
) {
  return withReopenableDatabase(async file => run(await seed(file, kind)));
}

async function seed(
  file: Parameters<Parameters<typeof withReopenableDatabase>[0]>[0],
  kind: DeletedSourceKind,
) {
  const records = createRecordRepository(file.database);
  await records.put('appointment', appointment);
  await records.sourceRecords.create(
    kind === 'recording'
      ? audioSourceRecord(removedSourceId)
      : {
          ...sourceRecord(removedSourceId),
          contentHash: 'sha256:' + 'b'.repeat(64),
        },
  );
  await records.sourceRecords.create({
    ...sourceRecord(keptSourceId),
    contentHash: 'sha256:' + 'c'.repeat(64),
  });
  for (const [id, sourceId] of [
    ['removed-span', removedSourceId],
    ['kept-span', keptSourceId],
  ])
    await records.evidenceSpans.create({
      ...evidenceSpan(id, sourceId),
      locator: { kind: 'text_range', startOffset: 0, endOffset: 15 },
    });
  const questions = [
    question('question-1', appointment.id, 1, ['removed-span']),
    question('question-2', appointment.id, 2, ['kept-span']),
  ].map(row => VisitQuestionCreateSchema.parse(row));
  for (const row of questions) await records.put('visit_question', row);
  const answer = await createVisitQuestionRecordRepository(file.database, {
    clock: () => now,
  }).saveManual({
    appointmentId: appointment.id,
    questionId: 'question-1',
    expectedQuestionRevision: (await readVisitQuestionRevision(
      file.database,
      'question-1',
    ))!,
    answer: savedAnswer,
  });
  return {
    questions,
    answer,
    get database() {
      return file.database;
    },
    get records() {
      return createRecordRepository(file.database);
    },
    get evidence() {
      return createLocalHealthEvidenceRepository(file.database);
    },
    reopen: () => file.reopen(),
    usePreviousTriggers: () =>
      installPreviousVisitDeletionTriggers(file.database),
    /** Delete the cited source as the app does. The calling test must mock
     * `secureDatabase` and `localE5RagService`. */
    async removeSource() {
      jest
        .mocked(openLocalStorage)
        .mockResolvedValue(createRecordRepository(file.database));
      jest
        .mocked(openLocalAgentMemoryDatabase)
        .mockResolvedValue(file.database);
      jest.mocked(createLocalE5RagService).mockReturnValue({
        prepare: async () => {},
        deleteChunks: async () => {},
      } as never);
      const memory = await createAgentMemory({
        storage: new SqlCipherAgentMemoryStorage(file.database),
        embedder: {
          embed: async texts => texts.map(() => Float32Array.of(1, 0)),
        },
      });
      try {
        return await removeLocalSourceWithMemory(removedSourceId, memory);
      } finally {
        await memory.close();
      }
    },
    /** The saved list as At a Glance reads it, or as a tool does. */
    load(currentEvidenceOnly?: true) {
      return loadSavedVisitQuestionState({
        appointmentId: appointment.id,
        records: createRecordRepository(file.database),
        sourceReader: createLocalHealthEvidenceRepository(file.database),
        registry: new LocalEvidenceReferenceRegistry(),
        ...(currentEvidenceOnly && { currentEvidenceOnly }),
      });
    },
  };
}
