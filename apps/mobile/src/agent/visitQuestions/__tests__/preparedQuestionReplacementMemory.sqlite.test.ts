import { createRecordRepository, runMigrations } from '@orot/storage';
import { VisitQuestionSchema } from '@orot/domain';
import type { AgentMemoryInput } from '@orot/agent-memory';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { saveReviewedVisitQuestions } from '../persistence';
import {
  appointment,
  evidenceSpan,
  input,
  oldQuestion,
  repository,
  sourceRecord,
} from '../testSupport/persistenceFixtures';

test('replaces only this appointment list and writes a source-linked human-reviewed memory', async () => {
  const fixture = repository({
    appointment: [appointment],
    source_record: [sourceRecord],
    evidence_span: [evidenceSpan],
    visit_question: [
      oldQuestion('old-a', 'appointment-1'),
      oldQuestion('old-b', 'appointment-2'),
      oldQuestion('legacy'),
    ],
  });
  const connection = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(connection.database);
    const store = createRecordRepository(connection.database);
    await store.put('appointment', appointment);
    await store.put('source_record', sourceRecord as never);
    await store.put('evidence_span', evidenceSpan as never);
    for (const row of fixture.list('visit_question')) {
      await store.put('visit_question', VisitQuestionSchema.parse(row));
    }
    const remembered: AgentMemoryInput[] = [];
    const memory = {
      async remember(value: AgentMemoryInput) {
        remembered.push(value);
        return 'memory-1';
      },
    };

    const result = await saveReviewedVisitQuestions({
      ...input(fixture, { memory }),
      repository: store,
    });

    expect(result.memoryStatus).toBe('saved');
    expect(result.questions).toHaveLength(1);
    expect(result.questions[0]).toMatchObject({
      id: 'synthetic-question-1',
      appointmentId: 'appointment-1',
      position: 1,
      evidenceSpanIds: ['span-1'],
      provenance: {
        origin: 'derived',
        sourceRecordIds: ['appointment-1', 'source-1'],
      },
      reviewState: { status: 'reviewed', reviewerId: 'local-user' },
    });
    expect(await store.list('visit_question')).toEqual(
      expect.arrayContaining([
        oldQuestion('old-b', 'appointment-2'),
        oldQuestion('legacy'),
        result.questions[0],
      ]),
    );
    expect(await store.get('visit_question', 'old-a')).toBeNull();
    expect(remembered[0]).toMatchObject({
      memoryKey: 'visit-question-review:appointment-1',
      kind: 'reviewed_interaction',
      provenance: {
        sourceIds: [result.questions[0]!.id, 'appointment-1', 'source-1'],
        reviewState: 'human_reviewed',
      },
    });
  } finally {
    connection.close();
  }
});
