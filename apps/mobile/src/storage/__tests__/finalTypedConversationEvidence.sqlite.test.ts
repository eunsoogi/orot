import { setupFinalSaveEvidence } from '../testSupport/finalSaveEvidenceFixture';

const amend =
  "UPDATE health_observations SET payload_json = json_set(payload_json, '$.value.amount', 999)";
const answerWrite = /^INSERT INTO conversation_artifacts /;
const authorityRead =
  /^SELECT generation, version FROM conversation_artifact_sessions/;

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
      if (answerWrite.test(sql)) directWrite ??= host.database.execute(amend);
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

test('a cancellation during the save rolls the answer back', async () => {
  const host = await setupFinalSaveEvidence();
  try {
    const cancellation = new AbortController();
    host.hooks.afterStatement = sql => {
      if (answerWrite.test(sql)) cancellation.abort();
    };
    await expect(
      host.store.append(host.artifact, cancellation.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    await host.assertRolledBack();
  } finally {
    host.close();
  }
});

test('a failed settlement rolls the answer back and a retry saves it', async () => {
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
    await host.store.append(host.artifact);
    expect(
      (await host.database.execute('SELECT status FROM conversation_requests'))
        .rows,
    ).toEqual([{ status: 'completed' }]);
  } finally {
    host.close();
  }
});
