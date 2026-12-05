import { setupFinalSaveEvidence } from '../testSupport/finalSaveEvidenceFixture';

const amend =
  "UPDATE health_observations SET payload_json = json_set(payload_json, '$.value.amount', 999)";
const typedRead =
  /r\.payload_json AS source_json[\s\S]+FROM health_observations r/;
const authorityRead =
  /^SELECT generation, version FROM conversation_artifact_sessions/;

test.each([1, 8, 32])(
  'materializes overlapping rows once for %i retained references',
  async aliases => {
    for (const owned of [false, true]) {
      const host = await setupFinalSaveEvidence(owned, aliases, 100);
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
  const host = await setupFinalSaveEvidence();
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
    const cancellation = new AbortController();
    host.hooks.afterCallback = () => {
      // Cancellation delivered after the callback cannot jump ahead of COMMIT.
      expect(
        host.sibling.prepare('SELECT status FROM conversation_requests').get(),
      ).toEqual({ status: 'completed' });
      cancellation.abort();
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
    await host.store.append(host.artifact, cancellation.signal);
    await directWrite;
    expect(dispatched).toBe(true);
    // The committed answer stays as saved; the changed record is withdrawn
    // from its evidence instead of removing the answer (#3158).
    expect(
      (await host.database.execute('SELECT status FROM conversation_requests'))
        .rows,
    ).toEqual([{ status: 'completed' }]);
    expect(
      (
        await host.database.execute(
          'SELECT COUNT(*) AS count FROM conversation_artifact_withdrawn_sources',
        )
      ).rows,
    ).not.toEqual([{ count: 0 }]);
  } finally {
    host.close();
  }
});

test.each(['commit', 'rollback'] as const)(
  'a second WAL writer can %s before promotion to writer',
  async outcome => {
    const host = await setupFinalSaveEvidence();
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
    const host = await setupFinalSaveEvidence();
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
  const host = await setupFinalSaveEvidence();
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
  const host = await setupFinalSaveEvidence();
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
  const host = await setupFinalSaveEvidence();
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
  const host = await setupFinalSaveEvidence();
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
