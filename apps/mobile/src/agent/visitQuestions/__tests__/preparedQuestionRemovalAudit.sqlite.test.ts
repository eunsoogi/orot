import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createManualVisitRecords } from '../../../ragConversation/manualVisitRecordService';
import {
  createRecordRepository,
  createVisitQuestionRecordRepository,
  readVisitQuestionRevision,
  runMigrations,
} from '@orot/storage';
import type { VisitQuestionCreate } from '@orot/domain';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { saveReviewedVisitQuestions } from '../persistence';
import { localEvidenceFingerprint } from '../evidence';
import {
  appointment,
  candidate,
  evidenceSpan,
  input,
  repository,
  sourceRecord,
} from '../testSupport/persistenceFixtures';

const a = { ...candidate, identity: { id: 'question-a' } };
const b = {
  ...candidate,
  identity: { id: 'question-b' },
  questionText: '이 기록을 진료 때 어떻게 설명할까요?',
};
const snapshot = (rows: readonly VisitQuestionCreate[]) =>
  rows.map(row => ({ id: row.id, revision: localEvidenceFingerprint(row) }));
const review = (question: typeof a, row: VisitQuestionCreate) => ({
  ...question,
  identity: { id: row.id, expectedRevision: localEvidenceFingerprint(row) },
});

import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';

test('removing one prepared question on Save detaches its authored answer and history but preserves its neighbor after reopening', async () => {
  const directory = mkdtempSync(
    join(tmpdir(), 'orot-visit-question-removal-audit-'),
  );
  const path = join(directory, 'records.sqlite');
  const opened = openSqliteTestDatabase(path);
  try {
    await runMigrations(opened.database);
    const records = createRecordRepository(opened.database);
    const official = createVisitQuestionRecordRepository(opened.database, {
      clock: () => '2026-10-07T04:00:00.000Z',
    });
    await records.put('appointment', appointment);
    await records.put('source_record', sourceRecord as never);
    await records.put('evidence_span', evidenceSpan as never);
    const base = { ...input(repository()), repository: records };
    const saved = await saveReviewedVisitQuestions({
      ...base,
      questions: [a, b],
      expectedSavedQuestions: [],
    });
    const [removed, neighbor] = saved.questions;
    if (!removed || !neighbor) throw new Error('Missing synthetic questions');
    const write = async (question: typeof removed, answer: string) => {
      const revision = await readVisitQuestionRevision(
        opened.database,
        question.id,
      );
      const confirmed = await official.saveManual({
        appointmentId: appointment.id,
        questionId: question.id,
        expectedQuestionRevision: revision!,
        answer,
      });
      const edited = await official.edit({
        id: confirmed.id,
        expectedRevision: confirmed.revision,
        answer: answer + ' revised',
      });
      return { edited, history: [confirmed, edited] };
    };
    const targetAnswer = await write(removed, 'Synthetic target');
    const peerAnswer = await write(neighbor, 'Synthetic neighbor');
    expect(await official.history(targetAnswer.edited.id)).toEqual(
      targetAnswer.history,
    );
    expect(await official.history(peerAnswer.edited.id)).toEqual(
      peerAnswer.history,
    );
    const archive = createConversationArtifactStorage(opened.database);
    await archive.createSession(
      'synthetic-session',
      await archive.currentGeneration(),
    );
    const archivedQuestions = {
      visitQuestions: {
        appointmentId: appointment.id,
        candidates: saved.questions.map(question => ({
          identity: { id: question.id },
          questionText: question.questionText,
        })),
      },
    };
    await opened.database.execute(
      'INSERT INTO conversation_artifacts (id,session_id,created_at,result_json) VALUES (?,?,?,?)',
      [
        'mixed-copy',
        'synthetic-session',
        appointment.effectiveAt,
        JSON.stringify(archivedQuestions),
      ],
    );

    await saveReviewedVisitQuestions({
      ...base,
      questions: [review(b, neighbor)],
      expectedSavedQuestions: snapshot(saved.questions),
    });
    expect(await records.get('visit_question', removed.id)).toBeNull();
    const detached = await createManualVisitRecords(
      opened.database,
    ).loadDeletedSourceAnswers(appointment.id);
    expect(detached).toMatchObject([
      {
        id: targetAnswer.edited.id,
        answer: targetAnswer.edited.answer,
        sourceDeleted: true,
        questionText: '',
      },
    ]);
    const history = await official.history(targetAnswer.edited.id);
    expect(history.map(row => row.answer)).toEqual(
      targetAnswer.history.map(row => row.answer),
    );
    expect(
      history.every(
        row =>
          row.sourceDeleted && row.questionText === '' && !row.questionSources,
      ),
    ).toBe(true);
    await expect(
      official.edit({
        id: targetAnswer.edited.id,
        expectedRevision: targetAnswer.edited.revision,
        answer: 'Synthetic late edit',
      }),
    ).rejects.toThrow('The official answer changed before editing.');
    expect(await official.history(targetAnswer.edited.id)).toEqual(history);
    expect(await official.history(peerAnswer.edited.id)).toEqual(
      peerAnswer.history,
    );
    const copy = await opened.database.execute(
      "SELECT result_json FROM conversation_artifacts WHERE id='mixed-copy'",
    );
    expect(
      JSON.parse(String(copy.rows[0]?.result_json)).visitQuestions.candidates,
    ).toEqual([archivedQuestions.visitQuestions.candidates[1]]);
    await expect(records.put('visit_question', removed)).rejects.toThrow(
      'Deleted generated question cannot be restored.',
    );

    const reopened = openSqliteTestDatabase(path);
    try {
      const cold = createVisitQuestionRecordRepository(reopened.database);
      const persisted = createRecordRepository(reopened.database);
      expect(await persisted.get('visit_question', removed.id)).toBeNull();
      expect(await persisted.get('visit_question', neighbor.id)).toMatchObject({
        id: neighbor.id,
        questionText: neighbor.questionText,
        position: 1,
      });
      expect(await persisted.get('appointment', appointment.id)).toMatchObject({
        id: appointment.id,
      });
      expect(await cold.history(targetAnswer.edited.id)).toEqual(history);
      expect(
        await createManualVisitRecords(
          reopened.database,
        ).loadDeletedSourceAnswers(appointment.id),
      ).toEqual(detached);
      expect(await cold.history(peerAnswer.edited.id)).toEqual(
        peerAnswer.history,
      );
    } finally {
      reopened.close();
    }
  } finally {
    opened.close();
    rmSync(directory, { force: true, recursive: true });
  }
});
