import type { SqlDatabase } from '@orot/storage';

export const authoredAt = '2026-10-05T00:00:00.000Z';
const date = authoredAt;

/** One prepared question built on the AI result `id`, the person's own official
 * answer to it, and an answer that rests on nothing. */
export async function saveAuthoredVisitAnswers(
  db: SqlDatabase,
  {
    kind,
    id,
    scenario,
  }: { readonly kind: string; readonly id: string; readonly scenario: string },
) {
  const sources = [
    kind === 'generated_conversation'
      ? { kind, id, type: 'conversation_turn', revision: 'r1' }
      : {
          kind: 'generated_summary',
          id,
          type: 'disease_possibilities',
          revision: 'r1',
        },
  ];
  const write = (table: string, key: string, payload: object) =>
    db.execute(
      `INSERT INTO ${table}(id,effective_at,recorded_at,ingested_at,payload_json) VALUES (?,?,?,?,?)`,
      [key, date, date, date, JSON.stringify(payload)],
    );
  await write('appointments', 'visit', {});
  await write('visit_questions', 'prepared', {
    appointmentId: 'visit',
    generatedArtifactSources: sources,
  });
  const original = {
    id: 'official',
    effectiveAt: date,
    recordedAt: date,
    ingestedAt: date,
    provenance: { origin: 'user_reported', sourceRecordIds: [id] },
    reviewState: { status: 'unreviewed' },
    questionText: 'Synthetic deleted question body',
    questionRevision: 'v1:1',
    appointmentId: 'visit',
    questionId: 'prepared',
    questionSources: [{ generatedArtifactSources: sources }],
    revision: 1,
    sourceMethod:
      scenario === 'user_edit' ? 'ai_generated' : 'manual_confirmed',
    editOrigin: scenario === 'user_edit' ? 'user_edit' : 'manual_confirmation',
    answer: 'Synthetic authored answer',
  };
  await write('visit_question_records', 'official', original);
  if (scenario === 'historical answer') {
    const replace = (payload: object) =>
      db.execute(
        "UPDATE visit_question_records SET payload_json=? WHERE id='official'",
        [JSON.stringify(payload)],
      );
    await replace({
      ...original,
      revision: 2,
      editOrigin: 'user_edit',
      answer: 'Synthetic revised official answer',
    });
    await replace({
      ...original,
      revision: 3,
      sourceMethod: 'ai_generated',
      editOrigin: 'ai_analysis',
      answer: null,
    });
  }
  const neighbor = {
    ...original,
    id: 'neighbor',
    sourceMethod: 'manual_confirmed',
    editOrigin: 'manual_confirmation',
    questionId: 'elsewhere',
    questionSources: [],
  };
  await write('visit_question_records', 'neighbor', neighbor);
  return original;
}
