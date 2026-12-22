// #3144: display reads touch no record, evidence or period table, and never
// hand a value back to a database owner that retired during the read.
import { STORAGE_TABLES, type SqlDatabase } from '@orot/storage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { CONVERSATION_PREVIEW_SOURCE_TABLES } from '../conversationPreviewSchema';
import {
  answer,
  conversationDisplayScene as scene,
  fragment,
  identity,
  lease,
} from '../testSupport/conversationDisplayScene';
import { withoutSummaryRowCheck } from '../testSupport/conversationHistoryDisplayFixture';

/** Record tables and the period and summary inputs built from them. */
const EVIDENCE_TABLES = [
  ...Object.values(STORAGE_TABLES).map(value => value.table),
  'manual_history_entries',
  'agent_memory_records',
  'symptom_summary_runs',
  'transcript_artifact_staleness',
];

/** Run reads on a storage whose transactions record every SQL statement and
 * whose database owner can retire as soon as a transaction settles. */
function observedStorage(database: SqlDatabase) {
  const statements: string[] = [];
  let owned = true;
  let retireAfterRead = false;
  const observed: SqlDatabase = {
    ...database,
    execute: database.execute.bind(database),
    transaction: async operation => {
      const result = await database.transaction(tx =>
        operation({
          ...tx,
          execute: (sql, parameters) => {
            statements.push(sql);
            return tx.execute(sql, parameters);
          },
        }),
      );
      if (retireAfterRead) owned = false;
      return result;
    },
  };
  const storage = createConversationArtifactStorage(observed, () => owned);
  return {
    storage,
    statements,
    owned: () => owned,
    retireAfterNextRead() {
      retireAfterRead = true;
    },
  };
}

const reads = (table: string, statements: readonly string[]) =>
  statements.filter(sql => new RegExp(`\\b${table}\\b`, 'u').test(sql));

test('display reads no record, evidence or period table', async () => {
  const f = await scene();
  try {
    const o = observedStorage(f.database);
    await o.storage.currentGeneration();
    o.statements.length = 0;
    expect(await o.storage.readInterruptedPreview(lease)).toBe(fragment);
    // A source write removes every preview in its own transaction, so the
    // preview display needs no source table, deletion marker or period query.
    for (const table of CONVERSATION_PREVIEW_SOURCE_TABLES)
      expect([table, reads(table, o.statements)]).toEqual([table, []]);
    o.statements.length = 0;
    expect(await o.storage.readCommittedCompletion(identity)).toBe(answer);
    expect(
      await o.storage.readSavedConversationAnswer(
        identity.messageId,
        () => true,
      ),
    ).toBe(answer);
    // Completed and saved answers read only conversation access metadata, and
    // whether a summary that they were built on still has a row.
    const read = o.statements.map(withoutSummaryRowCheck);
    for (const table of EVIDENCE_TABLES)
      expect([table, reads(table, read)]).toEqual([table, []]);
  } finally {
    f.close();
  }
});

test('a source deletion still removes the stored preview on write', async () => {
  const f = await scene();
  try {
    await f.repository.delete('health_observation', f.inside.id);
    expect(await f.reopened.readInterruptedPreview(lease)).toBeNull();
  } finally {
    f.close();
  }
});

test.each(['preview', 'completion', 'saved answer'] as const)(
  'a %s read is not returned to an owner that retired during the read',
  async kind => {
    const f = await scene();
    try {
      const o = observedStorage(f.database);
      await o.storage.currentGeneration();
      o.retireAfterNextRead();
      const value = await (kind === 'preview'
        ? o.storage.readInterruptedPreview(lease)
        : kind === 'completion'
          ? o.storage.readCommittedCompletion(identity)
          : o.storage.readSavedConversationAnswer(identity.messageId, o.owned));
      expect(o.owned()).toBe(false);
      expect(value).toBeNull();
    } finally {
      f.close();
    }
  },
);
