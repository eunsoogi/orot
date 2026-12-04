import { createRecordRepository, runMigrations } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import type { SavedRecordSummarySource } from '../../diseaseHypotheses/savedSummaries';
import { reference } from '../../diseaseHypotheses/taskTestSupport';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { openFinalSaveSqlite } from '../testSupport/finalSaveSqlite';

const amend =
  "UPDATE health_observations SET payload_json = json_set(payload_json, '$.value.amount', 999)";
const typedRead =
  /r\.payload_json AS source_json[\s\S]+FROM health_observations r/;
const authorityRead =
  /^SELECT generation, version FROM conversation_artifact_sessions/;

async function setup(owned = true, aliases = 8, count = 1) {
  const host = openFinalSaveSqlite(owned);
  const { database } = host;
  try {
    await runMigrations(database);
    const records = createRecordRepository(database);
    const selected: SavedRecordSummarySource['records'][number][] = [];
    for (let index = 0; index < count; index++) {
      const row = healthObservation(
        'synthetic-health-' + index,
        'heart_rate',
        '2026-10-01T00:00:00Z',
      );
      await records.put('health_observation', row);
      selected.push({
        kind: 'health_observation' as const,
        id: row.id,
        revision: fingerprint(row),
      });
    }
    const artifact = {
      id: 'synthetic-turn',
      sessionId: 'synthetic-session',
      createdAt: '2026-10-05T00:00:00.000Z',
      providerId: 'synthetic',
      modelId: 'synthetic',
      status: 'complete' as const,
      question: 'Synthetic question',
      answer: 'Synthetic answer',
      sources: Array.from({ length: aliases }, (_, index) => ({
        reference: {
          ...reference,
          sourceId: 'synthetic-source-' + index,
          evidenceId: 'synthetic-reference-' + index,
        },
        records: selected,
      })),
    };
    const store = createConversationArtifactStorage(database);
    await store.createSession(
      artifact.sessionId,
      await store.currentGeneration(),
    );
    await store.startRequest({
      id: artifact.id,
      sessionId: artifact.sessionId,
      sessionVersion: 0,
      question: artifact.question,
      createdAt: artifact.createdAt,
    });
    const assertRolledBack = async () => {
      const read = async (table: string) =>
        (await database.execute('SELECT 1 FROM ' + table)).rows;
      expect(await read('conversation_artifacts')).toEqual([]);
      expect(await read('conversation_artifact_sources')).toEqual([]);
      expect(await read('conversation_completions')).toEqual([]);
      expect(
        (await database.execute('SELECT status FROM conversation_requests'))
          .rows,
      ).toEqual([{ status: 'active' }]);
    };
    return { ...host, artifact, store, assertRolledBack };
  } catch (error) {
    host.close();
    throw error;
  }
}

test.each([1, 8, 32])(
  'materializes overlapping rows once for %i retained references',
  async aliases => {
    for (const owned of [false, true]) {
      const host = await setup(owned, aliases, 100);
      try {
        const reads: number[] = [];
        host.hooks.afterStatement = (sql, count) => {
          if (typedRead.test(sql)) reads.push(count);
        };
        await host.store.append(host.artifact);
        expect(reads).toEqual(Array(owned ? 1 : aliases).fill(100));
        host.hooks.afterStatement = undefined;
        expect((await host.store.read(host.artifact.id))?.sources).toEqual(
          host.artifact.sources,
        );
      } finally {
        host.close();
      }
    }
  },
);

test('parks same-handle mutation through SQLite commit and excludes a second WAL writer', async () => {
  const host = await setup();
  try {
    let directWrite: Promise<unknown> | undefined;
    let dispatched = false;
    host.hooks.direct = sql => {
      if (sql !== amend) return;
      // The direct write starts after the committed result becomes visible
      // on another handle. It can then invalidate that result normally.
      expect(
        host.sibling.prepare('SELECT status FROM conversation_requests').get(),
      ).toEqual({ status: 'completed' });
      expect(
        host.sibling
          .prepare('SELECT result_json FROM conversation_artifacts')
          .get(),
      ).toEqual({ result_json: JSON.stringify(host.artifact) });
      dispatched = true;
    };
    host.hooks.afterStatement = sql => {
      if (typedRead.test(sql)) directWrite ??= host.database.execute(amend);
    };
    host.hooks.beforeCommit = () => {
      expect(directWrite).toBeDefined();
      expect(dispatched).toBe(false);
      expect(() => host.sibling.exec(amend)).toThrow(/locked/);
      expect(
        host.sibling
          .prepare('SELECT COUNT(*) AS count FROM conversation_artifacts')
          .get(),
      ).toEqual({ count: 0 });
    };
    await host.store.append(host.artifact);
    await directWrite;
    expect(dispatched).toBe(true);
    expect(
      (await host.database.execute('SELECT status FROM conversation_requests'))
        .rows,
    ).toEqual([]);
  } finally {
    host.close();
  }
});

test.each(['commit', 'rollback'] as const)(
  'a second WAL writer can %s before promotion to writer',
  async outcome => {
    const host = await setup();
    try {
      let ran = false;
      host.hooks.afterStatement = sql => {
        if (!ran && authorityRead.test(sql)) {
          ran = true;
          host.sibling.exec('BEGIN IMMEDIATE');
          host.sibling.exec(amend);
          host.sibling.exec(outcome === 'commit' ? 'COMMIT' : 'ROLLBACK');
        }
      };
      if (outcome === 'commit') {
        await expect(host.store.append(host.artifact)).rejects.toThrow(
          /locked/,
        );
        await host.assertRolledBack();
      } else {
        await host.store.append(host.artifact);
        expect((await host.store.read(host.artifact.id))?.sources).toEqual(
          host.artifact.sources,
        );
      }
      expect(ran).toBe(true);
    } finally {
      host.close();
    }
  },
);

test.each([
  ['typed data', amend],
  [
    'session authority',
    'UPDATE conversation_artifact_sessions SET version = version + 1',
  ],
  [
    'request authority',
    "UPDATE conversation_requests SET status = 'cancelled'",
  ],
])(
  'reproves %s after own statements and rolls back failed proof',
  async (_label, mutate) => {
    const host = await setup();
    try {
      await host.database.execute(
        'CREATE TRIGGER synthetic_mutation AFTER INSERT ON conversation_completions BEGIN ' +
          mutate +
          '; END',
      );
      await expect(host.store.append(host.artifact)).rejects.toThrow(
        /changed|removed|active/,
      );
      await host.assertRolledBack();
      await host.database.execute('DROP TRIGGER synthetic_mutation');
      await host.store.append(host.artifact);
      expect((await host.store.read(host.artifact.id))?.sources).toEqual(
        host.artifact.sources,
      );
    } finally {
      host.close();
    }
  },
);

test('checks each alias revision and cancellation even after a typed row was reused', async () => {
  const host = await setup();
  try {
    const [first, second] = host.artifact.sources;
    await expect(
      host.store.append({
        ...host.artifact,
        sources: [
          first!,
          {
            ...second!,
            records: [{ ...second!.records[0]!, revision: 'different' }],
          },
        ],
      }),
    ).rejects.toMatchObject({ reason: 'changed' });
    await host.assertRolledBack();

    const cancellation = new AbortController();
    host.hooks.afterStatement = sql => {
      if (typedRead.test(sql)) cancellation.abort();
    };
    await expect(
      host.store.append(host.artifact, cancellation.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    await host.assertRolledBack();
  } finally {
    host.close();
  }
});

test('an idempotent legacy save holds the writer lock through the reused proof', async () => {
  const host = await setup();
  try {
    // A legacy artifact has no request row or permanent request identity.
    await host.database.execute('DELETE FROM conversation_requests');
    await host.database.execute('DELETE FROM conversation_request_identities');
    await host.store.append(host.artifact);
    let reads = 0;
    host.hooks.afterStatement = sql => {
      if (typedRead.test(sql)) reads++;
    };
    host.hooks.beforeCommit = () => {
      expect(reads).toBe(1);
      expect(() => host.sibling.exec(amend)).toThrow(/locked/);
    };
    await host.store.append(host.artifact);
    host.hooks.beforeCommit = undefined;
    expect((await host.store.read(host.artifact.id))?.sources).toEqual(
      host.artifact.sources,
    );
  } finally {
    host.close();
  }
});

test('an alias-specific tombstone still rejects the entire save', async () => {
  const host = await setup();
  try {
    await host.database.execute(
      'INSERT INTO source_deletion_tombstones (source_id) VALUES (?)',
      [host.artifact.sources[7]!.reference.evidenceId],
    );
    await expect(host.store.append(host.artifact)).rejects.toThrow(/removed/);
    await host.assertRolledBack();
  } finally {
    host.close();
  }
});

test('failed settlement rolls back the answer and a retry loads fresh rows', async () => {
  const host = await setup();
  try {
    host.hooks.beforeCommit = () => {
      throw new Error('Synthetic rollback before commit');
    };
    await expect(host.store.append(host.artifact)).rejects.toThrow(
      'Synthetic rollback',
    );
    await host.assertRolledBack();
    host.hooks.beforeCommit = undefined;
    host.sibling.exec(amend);
    await expect(host.store.append(host.artifact)).rejects.toMatchObject({
      reason: 'changed',
    });
    await host.assertRolledBack();
  } finally {
    host.close();
  }
});
