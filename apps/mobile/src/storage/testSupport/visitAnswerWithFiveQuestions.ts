import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { question } from '../../aiFeatures/integration/testSupport/savedVisitQuestionsTestSupport';
import { t } from '../../i18n';
import { visitQuestionsBookmarkTarget } from '../../ragConversation/visitQuestionsBookmarkTarget';
import type { ConversationArtifact } from '../conversationArtifactTypes';
import type { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { deletePreparedVisitQuestions } from '../deletePreparedVisitQuestions';
import { generated } from './savedResearchOverOneRecord';
import { createSavedVisitQuestionReferences } from '../savedVisitQuestionReferences';

/** One saved answer that prepared five questions for a visit, all of them saved
 * to the visit as well. Every text names its question, so that a test can look
 * for the deleted ones anywhere. Synthetic data. */
export const answerId = 'five';
export const visitId = appointment.id;
export const answerText = () => t('visitQuestions.conversation.answer.ready');
export const questionIds = ['q1', 'q2', 'q3', 'q4', 'q5'] as const;
export type QuestionId = (typeof questionIds)[number];
export const wordOf = (id: string) => `MARKER-${id.slice(1)}`;
export const questionText = (id: string) => `Question ${wordOf(id)}?`;
/** The questions that a text names, in order and without repeats. */
export const named = (value: unknown) =>
  [...new Set(JSON.stringify(value ?? null).match(/MARKER-\d/g) ?? [])].sort();
/** An opening of the model that repeats a question that is deleted later. */
export const opening = {
  callId: 'opening',
  text: `Opening that repeats ${questionText('q4')}`,
};

type Store = Readonly<{
  db: SqlDatabase;
  storage: ReturnType<typeof createConversationArtifactStorage>;
}>;
type Source = ConversationArtifact['sources'][number];

export async function saveVisitAnswer(
  { db, storage }: Store,
  {
    records = [],
    documents = {},
    ...fields
  }: Partial<ConversationArtifact> & {
    records?: readonly Source[];
    /** Text that only this question cites, from the source of the visit. */
    documents?: Partial<Record<QuestionId, string>>;
  } = {},
) {
  const repository = createRecordRepository(db);
  if (!(await repository.get('appointment', visitId)))
    await repository.put('appointment', appointment);
  const revision = fingerprint(await repository.get('appointment', visitId));
  const source = {
    sourceKind: 'personal_record' as const,
    sourceId: visitId,
    evidenceId: visitId,
    sourceRevision: revision,
    evidenceRevision: revision,
    reviewState: 'unreviewed' as const,
    locator: null,
    effectiveTime: null,
  };
  const value: ConversationArtifact = {
    id: answerId,
    sessionId: 'selected',
    createdAt: '2026-10-05T00:00:00.000Z',
    question: 'Synthetic request',
    answer: answerText(),
    providerId: 'synthetic-provider',
    modelId: 'synthetic-model',
    status: 'complete',
    sources: [
      ...records,
      {
        reference: source,
        records: [{ kind: 'appointment', id: visitId, revision }],
      },
    ],
    citations: records.map(record => record.reference),
    visitQuestions: {
      appointmentId: visitId,
      source,
      candidates: questionIds.map(id => ({
        identity: { id },
        questionText: questionText(id),
        rationale: `Reason ${wordOf(id)}`,
        priority: 'important' as const,
        citations: [documents[id] ?? []].flat().map(content => ({
          ...source,
          content,
        })),
      })),
    },
    ...fields,
  };
  await storage.startRequest({
    id: value.id,
    sessionId: value.sessionId,
    sessionVersion: 0,
    question: value.question,
    createdAt: value.createdAt,
  });
  await storage.append(value);
  for (const [index, id] of questionIds.entries())
    await repository.put('visit_question', {
      ...question(id, visitId, index + 1, []),
      questionText: questionText(id),
    });
  if (value.initialResponse)
    // The copy that the request keeps once the opening was reviewed.
    await db.execute(
      `UPDATE conversation_requests SET reviewed_opening_json = json_object('kind', 'reviewed-prompt-opening-v1',
        'callId', ?, 'text', ?, 'deletionEpoch', (SELECT deletions FROM health_context_generation WHERE singleton = 1)) WHERE id = ?`,
      [value.initialResponse.callId, value.initialResponse.text, value.id],
    );
  return value;
}

/** The saved answer as the source of another result. */
export const visitAnswerSource = async ({ storage }: Pick<Store, 'storage'>) =>
  generated(
    'generated_conversation',
    answerId,
    'conversation_turn',
    await storage.read(answerId),
  );

/** What the app does when the person deletes these questions of the visit. */
export const deleteQuestions = (db: SqlDatabase, ...ids: QuestionId[]) =>
  db.transaction(async tx => {
    await deletePreparedVisitQuestions(tx, visitId, ids);
  });

const lease = { id: 'selected', version: 0 };
export const visitBookmarks = (db: SqlDatabase) =>
  createSavedVisitQuestionReferences(
    db,
    async () => {},
    () => true,
  );
export async function bookmarkVisitAnswer({ db, storage }: Store) {
  const { visitQuestions } = (await storage.read(answerId))!;
  const { appointmentId, candidates } = visitQuestions!;
  return visitBookmarks(db).bookmarkVisitQuestions({
    artifactId: answerId,
    displayed: visitQuestionsBookmarkTarget(appointmentId, candidates)!,
    lease,
    current: () => true,
  });
}

/** Every stored place whose text matches. */
export async function placesOf(db: SqlDatabase, pattern: RegExp) {
  const { rows } = await db.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table'",
  );
  const places = new Set<string>();
  for (const { name } of rows)
    for (const row of (await db.execute(`SELECT * FROM "${String(name)}"`))
      .rows)
      for (const [column, value] of Object.entries(row))
        if (typeof value === 'string' && pattern.test(value))
          places.add(`${String(name)}.${column}`);
  return [...places].sort();
}

/** The answer was changed in another way than by a deletion of questions. */
export const rewriteAnswer = (db: SqlDatabase, result: string) =>
  db.execute(
    `UPDATE conversation_artifacts SET result_json = ${result} WHERE id = ?`,
    [answerId],
  );
export const isMarkedRewritten = async (db: SqlDatabase) =>
  (
    await db.execute(
      'SELECT 1 FROM conversation_invalid_parents WHERE id = ?',
      [answerId],
    )
  ).rows.length > 0;

/** What can happen to the answer after it was saved, and whether the person
 * and a model can still read what is left of it. */
export const visitAnswerStates = [
  {
    name: 'an answer that lost only deleted questions',
    readable: true,
    change: (db: SqlDatabase) => deleteQuestions(db, 'q5'),
  },
  {
    name: 'an answer rewritten in another way',
    readable: false,
    change: (db: SqlDatabase) =>
      rewriteAnswer(db, "json_set(result_json, '$.answer', 'Rewritten')"),
  },
  {
    name: 'an answer hidden by an earlier version',
    readable: false,
    async change(db: SqlDatabase) {
      await deleteQuestions(db, 'q5');
      // The earlier version wrote this mark and knew no reduced answers.
      await db.execute('DELETE FROM visit_answers_with_deleted_questions');
      await db.execute(
        'INSERT INTO conversation_invalid_parents (id) VALUES (?)',
        [answerId],
      );
    },
  },
] as const;

/** The whole list goes. What is stored no longer shows that the answer had
 * visit questions, so it counts as an answer of another kind: a person can
 * still read it, a model cannot. No code of the app writes this shape. */
export const removeQuestionList = (db: SqlDatabase) =>
  rewriteAnswer(db, "json_remove(result_json, '$.visitQuestions')");
