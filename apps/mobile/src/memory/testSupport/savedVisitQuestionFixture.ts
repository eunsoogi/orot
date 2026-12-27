import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createInlineVisitReview } from '../../nextVisitQuestions/inlineVisitReview';
import { gate } from '../../../test-support/deferred';
import type { DisplayMessage } from '../../ragConversation/conversationDisplayMessage';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';

export const questionText = '생성한 합성 진료 질문';
export const rationale = '이 질문의 합성 근거';
export const artifactId = 'visit-artifact';

export async function savedVisitQuestionFixture({
  includePersonalSource = false,
}: { includePersonalSource?: boolean } = {}) {
  const f = await setup();
  await f.repository.put('appointment', appointment);
  // The stored appointment reference matches the original repository revision rather than a UI draft.
  const original = (await f.repository.get('appointment', appointment.id))!;
  const revision = fingerprint(original);
  const reference = {
    ...f.personal.reference,
    sourceId: appointment.id,
    evidenceId: appointment.id,
    sourceRevision: revision,
    evidenceRevision: revision,
  };
  const generated = {
    identity: { id: 'generated' },
    questionText,
    rationale,
    priority: 'important' as const,
    citations: [],
  };
  const saved = {
    ...generated,
    identity: { id: 'editable', expectedRevision: 'later' },
    questionText: '편집된 목록의 다른 질문',
  };
  const value = await f.save(artifactId, {
    sources: [
      ...(includePersonalSource ? [f.personal] : []),
      {
        reference,
        records: [{ kind: 'appointment', id: appointment.id, revision }],
      },
    ],
    visitQuestions: {
      appointmentId: appointment.id,
      source: reference,
      candidates: [generated],
    },
  });
  const message: DisplayMessage = {
    id: 1,
    role: 'assistant',
    content: value.answer,
    retainedTurnId: artifactId,
    visitQuestions: {
      appointment: original,
      review: createInlineVisitReview(
        'live',
        [saved],
        [generated],
        [],
        () => generated.identity.id,
      ),
      validateSource: async () => true,
    },
  };
  return {
    ...f,
    value,
    message,
    generated,
    replaceQuestionText: (replacement: string) =>
      f.db.execute(
        'UPDATE conversation_artifacts SET result_json = ? WHERE id = ?',
        [
          JSON.stringify({
            ...value,
            visitQuestions: {
              ...value.visitQuestions!,
              candidates: [{ ...generated, questionText: replacement }],
            },
          }),
          artifactId,
        ],
      ),
    pinIds: async () =>
      (await f.storage.listSavedVisitQuestionReferences()).map(
        row => row.artifactId,
      ),
    retireArchived: (
      mode: 'missing' | 'closed' | 'hidden session' | 'new session version',
    ) => {
      const statements = {
        missing: 'DELETE FROM conversation_artifacts WHERE id = ?',
        closed: 'INSERT INTO conversation_invalid_parents (id) VALUES (?)',
        'hidden session':
          'UPDATE conversation_artifact_sessions SET hidden = 1 WHERE id = ?',
        'new session version':
          'UPDATE conversation_artifact_sessions SET version = version + 1 WHERE id = ?',
      };
      return f.db.execute(statements[mode], [
        mode === 'missing' || mode === 'closed' ? artifactId : 'selected',
      ]);
    },
    rawPinIds: async () => {
      const exists = (
        await f.db.execute(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'saved_visit_question_refs'",
        )
      ).rows.length;
      return exists
        ? (
            await f.db.execute(
              'SELECT artifact_id FROM saved_visit_question_refs',
            )
          ).rows.map(row => String(row.artifact_id))
        : [];
    },
    readOriginal: () =>
      f.storage.readSavedVisitQuestionReference(artifactId, () => true),
  };
}

/** Hold the existing writer's final SELECT, after its in-transaction native
 * confirmation and insert. Release always, including failed assertions. */
export function holdVisitBookmarkFinalRead(
  f: Awaited<ReturnType<typeof savedVisitQuestionFixture>>,
) {
  const finish = gate();
  const run = f.db.transaction.bind(f.db);
  let held = false;
  const intercept = jest.spyOn(f.db, 'transaction').mockImplementation(work =>
    run(tx =>
      work({
        ...tx,
        async execute(query, values) {
          if (
            query.includes('SELECT b.revision, a.result_json') &&
            query.includes('saved_visit_question_refs')
          ) {
            held = true;
            await finish.wait;
          }
          return tx.execute(query, values);
        },
      }),
    ),
  );
  return {
    held: () => held,
    release: finish.release,
    close() {
      finish.release();
      intercept.mockRestore();
    },
  };
}
