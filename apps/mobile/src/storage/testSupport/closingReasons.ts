import { createResearchArtifactStorage } from '../researchArtifactStorage';
import { setup } from './conversationHistoryDisplayFixture';
import { generated, result, session } from './savedResearchOverOneRecord';

/** Every reason that closes a saved answer for a model (#4624). Synthetic data. */
export type Fixture = Awaited<ReturnType<typeof setup>>;
export const places = ['far', 'near', 'own'] as const;
export type Place = (typeof places)[number];
export const turnText = (id: string) => ({
  question: `QUESTION-${id.toUpperCase()}-TEXT`,
  answer: `ANSWER-${id.toUpperCase()}-TEXT`,
});
export const turnAt = (minute: number) => `2026-10-05T00:0${minute}:00.000Z`;

type Source = ReturnType<typeof generated> | Fixture['personal'];
export type Reason = {
  /** What the answer at the place cites. */
  readonly source?: (f: Fixture) => Promise<Source>;
  /** The answer at the place was built on one more earlier answer. */
  readonly base?: true;
  /** The answer at the place itself is gone or not on the screen. */
  readonly gone?: true;
  readonly close: (f: Fixture, place: Place) => Promise<unknown>;
};

const link = (f: Fixture, id: string, kind: string, record: string) =>
  f.db.execute(
    'INSERT OR IGNORE INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES (?, ?, ?)',
    [id, kind, record],
  );
const summary = async (f: Fixture) => {
  await f.summaryStorage.append({ ...f.saved, id: 'health-summary' });
  return generated(
    'generated_summary',
    'health-summary',
    'symptom_summary',
    await f.summaryStorage.read('health-summary'),
  );
};
const research = async (f: Fixture) => {
  const storage = createResearchArtifactStorage(f.db);
  await storage.append(
    [result([f.personal])],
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
const record = async (f: Fixture) => f.personal;
const editRecord = (f: Fixture) => {
  const { value } = f.inside;
  if (value.kind !== 'quantity') throw new Error('Expected a quantity.');
  return f.repository.put('health_observation', {
    ...f.inside,
    value: { ...value, amount: 99 },
  });
};
const deleteRecord = (f: Fixture) =>
  f.repository.delete('health_observation', f.inside.id);
const deleteSummary = (f: Fixture) =>
  f.db.execute("DELETE FROM symptom_summary_runs WHERE id = 'health-summary'");
const deleteResearch = (f: Fixture) =>
  f.db.execute('DELETE FROM research_artifacts WHERE id = 1');
const deleteBase = (f: Fixture) =>
  f.db.execute("DELETE FROM conversation_artifacts WHERE id = 'base'");
/** Earlier builds closed an answer without this build's receipt. */
const withoutReceipt =
  (close: (f: Fixture) => Promise<unknown>) => async (f: Fixture) => {
    await close(f);
    await f.db.execute(
      "DELETE FROM saved_report_source_edits WHERE report_kind = 'generated_conversation'",
    );
  };
/** Only a mark is left of a source that the answer names. */
const mark =
  (table: string, column: string, value: string, kind: string) =>
  async (f: Fixture, place: Place) => {
    await f.db.execute(`INSERT INTO ${table} (${column}) VALUES (?)`, [value]);
    await link(f, place, kind, 'gone');
  };
const tombstone = (kind: string, table = 'source_deletion_tombstones') =>
  mark(table, 'source_id', `generated-artifact:${kind}:gone`, kind);
const builtOnOther = async (f: Fixture, place: Place) => {
  await f.save('other', { sessionId: 'foreign', ...turnText('other') });
  await link(f, place, 'generated_conversation', 'other');
};
const ownMark = (table: string) => (f: Fixture, place: Place) =>
  f.db.execute(`INSERT INTO ${table} (id) VALUES (?)`, [place]);

export const closingReasons = {
  // Writes of this build, with its own triggers.
  'cited record edited': { source: record, close: editRecord },
  'cited record deleted': { source: record, close: deleteRecord },
  'cited summary deleted': { source: summary, close: deleteSummary },
  'record behind the cited research deleted': {
    source: research,
    close: deleteRecord,
  },
  'cited research deleted': { source: research, close: deleteResearch },
  'earlier answer deleted': { base: true, close: deleteBase },
  'earlier answer rewritten': {
    base: true,
    gone: true,
    close: f =>
      f.db.execute(
        "UPDATE conversation_artifacts SET result_json = json_set(result_json, '$.answer', 'REWRITTEN') WHERE id = 'base'",
      ),
  },
  'answer itself deleted': {
    gone: true,
    close: (f, place) =>
      f.db.execute('DELETE FROM conversation_artifacts WHERE id = ?', [place]),
  },
  'built on an answer of a hidden conversation': {
    close: async (f, place) => {
      await builtOnOther(f, place);
      await f.storage.hideSession('foreign', 0);
    },
  },
  // The same without a receipt, as an earlier build left it.
  'cited summary deleted, no receipt': {
    source: summary,
    close: withoutReceipt(deleteSummary),
  },
  'cited research deleted, no receipt': {
    source: research,
    close: withoutReceipt(deleteResearch),
  },
  'earlier answer deleted, no receipt': {
    base: true,
    close: withoutReceipt(deleteBase),
  },
  // Only a mark is left.
  'summary closed': {
    close: mark(
      'conversation_invalid_summaries',
      'id',
      'gone',
      'generated_summary',
    ),
  },
  'summary tombstone': { close: tombstone('generated_summary') },
  'summary removed from memory': {
    close: tombstone('generated_summary', 'agent_memory_removed_sources'),
  },
  'research tombstone': { close: tombstone('generated_research') },
  'earlier answer tombstone': { close: tombstone('generated_conversation') },
  'earlier answer invalid': {
    close: mark(
      'conversation_invalid_parents',
      'id',
      'gone',
      'generated_conversation',
    ),
  },
  'earlier answer marked deleted': {
    close: mark(
      'conversation_deleted_artifacts',
      'id',
      'gone',
      'generated_conversation',
    ),
  },
  'research missing': {
    close: (f, place) => link(f, place, 'generated_research', 'research-77'),
  },
  'built on an answer of a removed conversation': {
    close: async (f, place) => {
      await builtOnOther(f, place);
      await f.db.execute(
        "INSERT INTO conversation_artifact_removed_sessions (id) VALUES ('foreign')",
      );
    },
  },
  'answer itself invalid': {
    gone: true,
    close: ownMark('conversation_invalid_parents'),
  },
  'answer itself marked deleted': {
    gone: true,
    close: ownMark('conversation_deleted_artifacts'),
  },
} satisfies Record<string, Reason>;
export type ClosingReason = keyof typeof closingReasons;
export const closingReasonNames = Object.keys(
  closingReasons,
) as ClosingReason[];
