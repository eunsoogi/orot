import type { SqlDatabase } from '@orot/storage';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import { setup } from './conversationHistoryDisplayFixture';
import { generated, result, session } from './savedResearchOverOneRecord';

/**
 * Three saved answers in one conversation, each built only on the one before
 * it: far <- near <- own. One reason closes `place` (#4624). Synthetic data.
 */
type Fixture = Awaited<ReturnType<typeof setup>>;
export const places = ['far', 'near', 'own'] as const;
export type Place = (typeof places)[number];
export const turnText = (id: string) => ({
  question: `QUESTION-${id.toUpperCase()}-TEXT`,
  answer: `ANSWER-${id.toUpperCase()}-TEXT`,
});
export const turnAt = (minute: number) => `2026-10-05T00:0${minute}:00.000Z`;

type Source = ReturnType<typeof generated> | Fixture['personal'];
type Reason = {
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

/** The conversation before anything is closed, and the way to close it. */
export async function answersBefore(
  name: ClosingReason,
  place: Place = 'near',
  long: { readonly padding?: number; readonly later?: number } = {},
) {
  const reason: Reason = closingReasons[name];
  const f = await setup();
  // One more open conversation, for a question from elsewhere.
  await f.storage.createSession(
    'elsewhere',
    await f.storage.currentGeneration(),
  );
  const parent = (id: string, minute: number) => ({
    id,
    createdAt: turnAt(minute),
  });
  if (reason.base)
    await f.save('base', { createdAt: turnAt(0), ...turnText('base') });
  const source = await reason.source?.(f);
  for (const [i, id] of places.entries()) {
    const parents = [
      ...(reason.base && id === place ? [parent('base', 0)] : []),
      ...(i ? [parent(places[i - 1]!, i)] : []),
    ];
    const text = turnText(id);
    await f.save(id, {
      createdAt: turnAt(i + 1),
      question: text.question,
      answer: text.answer + '.'.repeat(long.padding ?? 0),
      ...(parents.length ? { historicalDialogueParents: parents } : {}),
      ...(source && id === place
        ? { sources: [source], citations: [source.reference] }
        : {}),
    });
  }
  for (let n = 1; n <= (long.later ?? 0); n++)
    await f.save(`later${n}`, {
      createdAt: turnAt(3 + n),
      ...turnText(`later${n}`),
    });
  return { ...f, closeNow: () => reason.close(f, place) };
}

export async function closedAnswers(name: ClosingReason, place?: Place) {
  const f = await answersBefore(name, place);
  await f.closeNow();
  return f;
}

/** What Conversation shows with its text, in order. */
export async function shownAnswers(f: Pick<Fixture, 'storage'>) {
  const rows = await f.storage.readSessionPresentationMany('selected', 0, [
    ...places,
  ]);
  return places.filter((_, i) => {
    const row = rows[i];
    return row && 'answer' in row;
  });
}

/** Whether the conversation still has a saved turn that is not open: one of
 * the three, or the earlier answer that was rewritten. */
export async function hasClosedTurn(db: SqlDatabase, open: readonly string[]) {
  const { rows } = await db.execute(
    `SELECT 1 FROM conversation_artifacts WHERE session_id = 'selected'
      AND (id NOT IN (SELECT value FROM json_each(?))
        OR json_extract(result_json, '$.answer') = 'REWRITTEN')`,
    [JSON.stringify(['base', ...open])],
  );
  return rows.length > 0;
}

/** Every stored row of every table except the derived prompt summaries, which
 * a send may drop or write again (#4624, decision 13). */
export async function storedRows(db: SqlDatabase) {
  const { rows } = await db.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name",
  );
  const tables: Record<string, unknown> = {};
  for (const { name } of rows)
    if (
      name !== 'conversation_prompt_checkpoints' &&
      name !== 'conversation_prompt_routes'
    )
      tables[String(name)] = (
        await db.execute(`SELECT * FROM "${String(name)}"`)
      ).rows;
  return JSON.stringify(tables);
}
