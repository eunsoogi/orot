import { createManualHistoryRepository } from '@orot/storage';
import {
  audioSource,
  transcriptSegment,
} from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { removeLegacySymptom } from '../../../routes/legacySymptomDeletion';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import {
  deleteRecord,
  editRecord,
} from '../../../storage/testSupport/closingReasonsThroughReports';
import type { setup } from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  replacedDay,
  second,
} from '../../../storage/testSupport/replacedDailyReport';
import { saveAgain } from '../../../storage/testSupport/savedDailyReportDays';
import {
  generated,
  saveResearch,
} from '../../../storage/testSupport/savedResearchOverOneRecord';
import type { ReviewMemoryScene } from './reviewMemoryScene';

export type Results = Awaited<ReturnType<typeof setup>>;
type Refusal = {
  /** Stores what the question rests on and returns how the question names it. */
  readonly cite: (s: ReviewMemoryScene, f: Results) => Promise<object>;
  /** What happens to it after the question was saved. */
  readonly refuse: (s: ReviewMemoryScene, f: Results) => Promise<unknown>;
};
const at = '2026-10-05T00:00:00.000Z';
const recordIds = (...ids: string[]) => ({ ids });
const rests = ({
  kind,
  id,
  revision,
  reference,
}: ReturnType<typeof generated>) => ({
  generatedArtifactSources: [
    { kind, id, revision, type: reference.locator.type },
  ],
});

/** Saved AI results of each kind, all over the record `f.inside`. */
const answer: Refusal['cite'] = async (_s, f) => {
  await f.save('answer', {
    sources: [f.personal],
    citations: [f.personal.reference],
  });
  const saved = await f.storage.read('answer');
  return rests(
    generated('generated_conversation', 'answer', 'conversation_turn', saved),
  );
};
const summary: Refusal['cite'] = async (_s, f) => {
  const { analysis } = f.saved;
  await f.summaryStorage.append({
    ...{ ...f.saved, id: 'summary', sources: [f.personal] },
    analysis: {
      ...analysis,
      hypotheses: analysis.hypotheses.map(section => ({
        ...section,
        supportingEvidence: [f.personal.reference],
      })),
    },
  });
  const saved = await f.summaryStorage.read('summary');
  return rests(
    generated('generated_summary', 'summary', 'symptom_summary', saved),
  );
};
const research: Refusal['cite'] = async (_s, f) =>
  rests((await saveResearch(f)).source);
/** The current Daily Summary of a day. */
let day: Awaited<ReturnType<typeof replacedDay>>;
const daily: Refusal['cite'] = async (_s, f) => {
  day = await replacedDay(f.db);
  return {
    generatedArtifactSources: [
      {
        ...{ kind: 'generated_summary', type: 'daily_report', id: second },
        revision: 'synthetic-revision',
      },
    ],
  };
};
const remove =
  (row: string): Refusal['refuse'] =>
  (_s, f) =>
    f.db.execute(`DELETE FROM ${row}`);
const editItsRecord: Refusal['refuse'] = (_s, f) => editRecord(f);
const deleteItsRecord: Refusal['refuse'] = (_s, f) => deleteRecord(f);

/** Every reference that keeps a question out of the memory, by what happened to
 * it after the question was saved. Synthetic data, real writers. */
export const refusals: Record<string, Refusal> = {
  'a transcript that was corrected afterwards': {
    cite: async s => {
      await s.records.put('source_record', audioSource('recording'));
      const segment = transcriptSegment('recording');
      await s.records.transcripts.append([segment]);
      return recordIds(segment.id);
    },
    refuse: s =>
      s.records.transcripts.correct(
        transcriptSegment('recording').id,
        '고친 합성 글',
        at,
      ),
  },
  'an AI answer that was deleted': {
    cite: answer,
    refuse: remove("conversation_artifacts WHERE id = 'answer'"),
  },
  'an AI answer in a deleted conversation': {
    cite: answer,
    refuse: (_s, f) => f.storage.removeOwnedSession('selected', 0),
  },
  'an AI answer closed by an edit': { cite: answer, refuse: editItsRecord },
  'an AI answer closed by a deleted record': {
    cite: answer,
    refuse: deleteItsRecord,
  },
  'a health summary that was deleted': {
    cite: summary,
    refuse: remove("symptom_summary_runs WHERE id = 'summary'"),
  },
  'a health summary closed by an edit': {
    cite: summary,
    refuse: editItsRecord,
  },
  'a health summary of an unknown period': {
    cite: summary,
    refuse: (_s, f) =>
      f.db.execute(
        "INSERT OR REPLACE INTO summary_period_policy(summary_id, status) VALUES ('summary', 'quarantined')",
      ),
  },
  'a Daily Summary that was deleted': {
    cite: daily,
    refuse: remove(`symptom_summary_runs WHERE id = '${second}'`),
  },
  'a Daily Summary that a newer one replaced': {
    cite: daily,
    refuse: (_s, f) => saveAgain(day, f.db, second),
  },
  'a research result that was deleted': {
    cite: research,
    refuse: remove('research_artifacts WHERE id = 1'),
  },
  'a research result closed by an edit': {
    cite: research,
    refuse: editItsRecord,
  },
  'a research result of an unknown period': {
    cite: research,
    refuse: (_s, f) =>
      f.db.execute(
        "INSERT OR REPLACE INTO research_period_policy(artifact_id, status) VALUES (1, 'quarantined')",
      ),
  },
  'an AI answer of an unknown period': {
    cite: answer,
    refuse: async (_s, f) => {
      await f.db.execute(
        "INSERT INTO conversation_tool_events VALUES ('selected', 'answer', ?, 'run', 'call', '{}')",
        [at],
      );
      await f.db.execute(
        "INSERT OR REPLACE INTO tool_period_policy VALUES ('selected', 'run', 'call', 'quarantined')",
      );
    },
  },
  'a deleted symptom': {
    cite: async s => {
      await s.records.put('symptom_entry', {
        ...{ id: 'symptom', description: '합성 증상', status: 'active' },
        ...{ effectiveAt: at, recordedAt: at, ingestedAt: at },
        provenance: { origin: 'user_reported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
      });
      return recordIds('symptom');
    },
    refuse: s =>
      removeLegacySymptom(
        s.records,
        { deleteSymptom: async () => {} },
        'symptom',
      ),
  },
  'a note whose conversation was deleted': {
    cite: async (_s, f) => {
      // The person confirmed this sentence as a note in the conversation.
      const turn = {
        ...{ sessionId: 'selected', sessionVersion: 0 },
        question: '기억해 줘: 합성 메모예요.',
      };
      await f.storage.startRequest({ ...turn, id: 'remember', createdAt: at });
      await saveConversationHealthHistory(
        f.db,
        { ...turn, requestId: 'remember', localOnly: true },
        new AbortController().signal,
      );
      const [note] = await createManualHistoryRepository(f.db).list();
      return recordIds(note!.id);
    },
    refuse: (_s, f) => f.storage.removeOwnedSession('selected', 0),
  },
};
