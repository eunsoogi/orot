// #3144: a conversation preview, a completed answer and a saved answer in
// Memory are validated when they are written and shown as saved afterwards.
// Display reads apply access only; reads that feed a new answer stay strict.
import { STORAGE_TABLES, type SqlDatabase } from '@orot/storage';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import * as artifactFreshness from '../conversationArtifactFreshness';
import { setupConversationAnswerMemory } from '../conversationAnswerMemoryStore';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { CONVERSATION_PREVIEW_SOURCE_TABLES } from '../conversationPreviewSchema';
import { withoutSavedReportChecks } from '../testSupport/withoutSavedReportChecks';

const answer = 'Synthetic saved answer.';
const fragment = 'Synthetic interrupted fragment.';
const lease = { requestId: 'preview', sessionId: 'session', sessionVersion: 0 };
const identity = {
  requestId: 'answer',
  sessionId: 'session',
  messageId: 'answer',
  sessionVersion: 0,
};

async function scene() {
  const f = await healthContextFixture();
  const store = createConversationArtifactStorage(f.database);
  await store.createSession('session', await store.currentGeneration());
  const request = {
    id: identity.requestId,
    sessionId: 'session',
    sessionVersion: 0,
    question: 'Synthetic question',
    createdAt: '2026-11-13T00:00:00.000Z',
  };
  await store.startRequest(request);
  await store.append({
    ...request,
    providerId: 'provider',
    modelId: 'model',
    status: 'complete',
    answer,
    sources: f.saved.sources,
  });
  await f.database.transaction(async tx => {
    await setupConversationAnswerMemory(tx);
    await tx.execute(
      'INSERT INTO saved_conversation_answer_refs (artifact_id, saved_at) VALUES (?, ?)',
      [identity.messageId, '2026-11-13T00:00:01.000Z'],
    );
  });
  await store.startRequest({
    id: lease.requestId,
    sessionId: 'session',
    sessionVersion: 0,
    question: 'Synthetic follow-up',
    createdAt: '2026-11-13T00:00:02.000Z',
  });
  const boundary = await store.invalidatePreview(lease);
  const template = {
    providerId: 'provider',
    modelId: 'model',
    sources: f.saved.sources,
  };
  expect(await store.preparePreview(lease, boundary, template)).toBe(true);
  expect(await store.writePreview(lease, boundary, fragment)).toBe(true);
  await store.interruptRecoveredRequests();
  // A fresh storage handle stands for reopening the conversation.
  const reopened = createConversationArtifactStorage(f.database);
  // The test connection runs one transaction at a time.
  const show = async () => [
    await reopened.readInterruptedPreview(lease),
    await reopened.readCommittedCompletion(identity),
    await reopened.readSavedConversationAnswer(identity.messageId, () => true),
  ];
  return { ...f, store, reopened, show };
}

test('preview, completed answer and saved answer display make no validation call', async () => {
  const f = await scene();
  try {
    // Every content, evidence, record, period and calendar check is replaced
    // by a promise that never settles; a display that awaited one would hang.
    const shown = await withoutSavedReportChecks(f.show);
    expect(shown).toEqual([fragment, answer, answer]);
    // Reopening shows the same values with the same zero checks.
    expect(await withoutSavedReportChecks(f.show)).toEqual(shown);
  } finally {
    f.close();
  }
});

test('display does not wait for or re-read evidence after an aggregate-only change', async () => {
  const f = await scene();
  try {
    // #3142: the answer cites the period, not this row.
    await f.repository.delete('health_observation', f.inside.id);
    const [, completion, saved] = await withoutSavedReportChecks(f.show);
    expect([completion, saved]).toEqual([answer, answer]);
  } finally {
    f.close();
  }
});

test('reads that reuse the saved answer as model input stay strict', async () => {
  const f = await scene();
  try {
    const strict = jest.spyOn(
      artifactFreshness,
      'assertConversationArtifactCurrent',
    );
    try {
      expect((await f.reopened.read(identity.messageId))?.answer).toBe(answer);
      expect(strict).toHaveBeenCalled();
      strict.mockClear();
      await f.show();
      expect(strict).not.toHaveBeenCalled();
    } finally {
      strict.mockRestore();
    }
  } finally {
    f.close();
  }
});

test('hiding or removing the conversation still withdraws every display', async () => {
  const hidden = await scene();
  try {
    await hidden.store.hideSession('session', 0);
    expect(await withoutSavedReportChecks(hidden.show)).toEqual([
      null,
      null,
      null,
    ]);
  } finally {
    hidden.close();
  }
  const removed = await scene();
  try {
    await removed.store.deleteSession('session');
    expect(await withoutSavedReportChecks(removed.show)).toEqual([
      null,
      null,
      null,
    ]);
  } finally {
    removed.close();
  }
});

test('an explicitly deleted answer is no longer shown as completed or saved', async () => {
  const f = await scene();
  try {
    await f.database.execute(
      'INSERT INTO conversation_deleted_artifacts (id) VALUES (?)',
      [identity.messageId],
    );
    const [, completion, saved] = await withoutSavedReportChecks(f.show);
    expect([completion, saved]).toEqual([null, null]);
  } finally {
    f.close();
  }
});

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
    // Completed and saved answers read only conversation access metadata.
    for (const table of EVIDENCE_TABLES)
      expect([table, reads(table, o.statements)]).toEqual([table, []]);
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
