import { createResearchArtifactStorage } from '../researchArtifactStorage';
import type { Fixture, Place, Reason } from './closingReasons';
import { generated, result, session } from './savedResearchOverOneRecord';

/** Reasons that reach the answer through a health period or through a saved
 * summary or research that it cites (#4624, decision 16). Synthetic data. */
type Input = Fixture['saved']['sources'][number];
const run = (sql: string) => (f: Fixture) => f.db.execute(sql);

const period = async (f: Fixture): Promise<Input> => f.saved.sources[0]!;
const record = async (f: Fixture): Promise<Input> => f.personal;
/** An answer of another conversation. */
const answer = async (f: Fixture): Promise<Input> => {
  await f.save('other', {
    sessionId: 'foreign',
    question: 'QUESTION-OTHER',
    answer: 'ANSWER-OTHER',
  });
  return generated(
    'generated_conversation',
    'other',
    'conversation_turn',
    await f.storage.read('other'),
  );
};
/** A saved summary that was built on `input` only. */
export const summaryOver =
  (input: (f: Fixture) => Promise<Input>) => async (f: Fixture) => {
    const source = await input(f);
    const { analysis } = f.saved;
    await f.summaryStorage.append({
      ...f.saved,
      id: 'over',
      sources: [source],
      analysis: {
        ...analysis,
        hypotheses: analysis.hypotheses.map(section => ({
          ...section,
          supportingEvidence: [source.reference],
        })),
      },
    });
    return generated(
      'generated_summary',
      'over',
      'symptom_summary',
      await f.summaryStorage.read('over'),
    );
  };
/** Saved research that was built on `input` only. */
export const researchOver =
  (input: (f: Fixture) => Promise<Input>) => async (f: Fixture) => {
    const storage = createResearchArtifactStorage(f.db);
    await storage.append(
      [result([await input(f)])],
      await storage.currentGeneration(),
      undefined,
      session,
    );
    return generated(
      'generated_research',
      'research-1',
      'research_web_explanation',
      await storage.read(1),
    );
  };

export const editRecord = (f: Fixture) => {
  const { value } = f.inside;
  if (value.kind !== 'quantity') throw new Error('Expected a quantity.');
  return f.repository.put('health_observation', {
    ...f.inside,
    value: { ...value, amount: 99 },
  });
};
export const deleteRecord = (f: Fixture) =>
  f.repository.delete('health_observation', f.inside.id);
const moveRecord = (f: Fixture) =>
  f.repository.put('health_observation', {
    ...f.inside,
    effectiveAt: '2026-10-02T01:00:00Z',
  });
const removeConversation = (f: Fixture) =>
  f.storage.removeOwnedSession('foreign', 0);
/** The row is gone and nothing says why, as after an unknown earlier build. */
const lose = (row: string) => async (f: Fixture) => {
  await run(row)(f);
  for (const table of [
    'conversation_deleted_artifacts',
    'conversation_invalid_parents',
    'conversation_invalid_summaries',
    'conversation_artifact_withdrawn_sources',
    'saved_report_source_edits',
    'agent_memory_removed_sources',
    'source_deletion_tombstones',
  ])
    await run(`DELETE FROM ${table}`)(f);
};
const over = (
  source: (f: Fixture) => Promise<Input>,
  close: (f: Fixture) => Promise<unknown>,
) => ({ source, close: (f: Fixture) => close(f) });

export const reasonsThroughReports = {
  'record of the cited period edited': over(period, editRecord),
  'record of the cited period deleted': over(period, deleteRecord),
  'date of a record of the cited period edited': over(period, moveRecord),
  'record in the period of the cited summary edited': over(
    summaryOver(period),
    editRecord,
  ),
  'record in the period of the cited summary deleted': over(
    summaryOver(period),
    deleteRecord,
  ),
  'record in the period of the cited research edited': over(
    researchOver(period),
    editRecord,
  ),
  'record in the period of the cited research deleted': over(
    researchOver(period),
    deleteRecord,
  ),
  'record behind the cited summary edited': over(
    summaryOver(record),
    editRecord,
  ),
  'record behind the cited summary deleted': over(
    summaryOver(record),
    deleteRecord,
  ),
  'record behind the cited research edited': over(
    researchOver(record),
    editRecord,
  ),
  'cited summary built on an answer of a deleted conversation': over(
    summaryOver(answer),
    removeConversation,
  ),
  'cited research built on an answer of a deleted conversation': over(
    researchOver(answer),
    removeConversation,
  ),
  'cited summary built on research on an answer of a deleted conversation':
    over(summaryOver(researchOver(answer)), removeConversation),
  'cited summary missing, no mark': over(
    summaryOver(record),
    lose("DELETE FROM symptom_summary_runs WHERE id = 'over'"),
  ),
  'earlier answer missing, no mark': {
    close: async (f: Fixture, place: Place) =>
      f.db.execute(
        "INSERT INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES (?, 'generated_conversation', 'never-there')",
        [place],
      ),
  },
  'source of the question removed': {
    close: async (f: Fixture, place: Place) => {
      await f.db.execute(
        "INSERT INTO conversation_request_sources (request_id, source_id) VALUES (?, 'photo-original')",
        [place],
      );
      await run(
        "INSERT INTO conversation_request_removed_sources (id) VALUES ('photo-original')",
      )(f);
    },
  },
} satisfies Record<string, Reason>;

/** What happens to a cited period while nothing that was used changes. */
const again = (f: Fixture, change: object) =>
  f.repository.put('health_observation', { ...f.inside, ...change } as never);
export const changesThatKeepAnswers = {
  'a record is added': f => again(f, { id: 'added' }),
  'an added record is deleted': async f => {
    await again(f, { id: 'added', ingestedAt: '2999-01-01T00:00:00Z' });
    await f.repository.delete('health_observation', 'added');
  },
  'the same record is synced again': f => again(f, {}),
  'the same record is imported again': f =>
    again(f, { ingestedAt: '2999-01-01T00:00:00Z' }),
  'only statistics are added to the record': run(
    `UPDATE health_observations SET payload_json = json_set(payload_json,
      '$.heartRateSampleSummary', json('{"minimum":60,"maximum":70,"mean":65,"count":4}'))`,
  ),
} satisfies Record<string, (f: Fixture) => Promise<unknown>>;
export const citedOverPeriod = {
  period,
  summary: summaryOver(period),
  research: researchOver(period),
};
