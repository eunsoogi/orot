import type { SqlExecutor } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { removedDerivedResults } from '../removedDerivedResults';

async function fixture({
  summaryExists = true,
  artifactExists = true,
  exact = false,
} = {}) {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    if (summaryExists)
      await database.execute('CREATE TABLE symptom_summary_runs (id TEXT)');
    if (artifactExists)
      await database.execute(
        'CREATE TABLE conversation_deleted_artifacts (id TEXT)',
      );
  } catch (error) {
    close();
    throw error;
  }
  const counts = { catalog: 0, summaries: 0, artifactMark: 0, artifacts: 0 };
  let failCatalog = false;
  const commit = async (mutate: (tx: SqlExecutor) => Promise<void>) => {
    let removed:
      | { summaries?: ReadonlySet<string>; artifacts?: ReadonlySet<string> }
      | undefined;
    await database.transaction(async tx => {
      const traced: SqlExecutor = {
        async execute(query, params) {
          if (
            query.includes('sqlite_master') &&
            params?.[0] === 'symptom_summary_runs'
          ) {
            counts.catalog++;
            if (failCatalog) throw new Error('Synthetic catalog failure');
          }
          if (query === 'SELECT id FROM symptom_summary_runs')
            counts.summaries++;
          if (query.startsWith('SELECT coalesce(max(rowid)'))
            counts.artifactMark++;
          if (query.startsWith('SELECT id FROM conversation_deleted_artifacts'))
            counts.artifacts++;
          return tx.execute(query, params);
        },
      };
      const scope = removedDerivedResults(traced, exact ? 'exact' : undefined);
      await scope.beforeWrite();
      await mutate(tx);
      await scope.collect();
      removed = {
        summaries: scope.summaryIds(),
        artifacts: scope.artifactIds(),
      };
    });
    return removed;
  };
  return {
    database,
    commit,
    close,
    counts,
    failSummaryRead: () => {
      failCatalog = true;
    },
  };
}

test('authoritatively empty Summary snapshots avoid two lookups per committed page without dropping artifacts', async () => {
  const f = await fixture();
  try {
    // 61 write-bearing pages, like a large synthetic first-import run.
    for (let i = 0; i < 61; i++) {
      const artifact = 'synthetic-' + i;
      await expect(
        f.commit(async tx => {
          await tx.execute(
            'INSERT INTO conversation_deleted_artifacts VALUES (?)',
            [artifact],
          );
        }),
      ).resolves.toEqual({
        summaries: new Set(),
        artifacts: new Set([artifact]),
      });
    }
    expect(f.counts).toEqual({
      catalog: 61,
      summaries: 61,
      artifactMark: 61,
      artifacts: 61,
    });
  } finally {
    f.close();
  }
});

test('populated Summary snapshots still resolve removed runs and ignore earlier artifacts', async () => {
  const f = await fixture();
  try {
    await f.database.execute(
      "INSERT INTO symptom_summary_runs VALUES ('removed'), ('retained')",
    );
    await f.database.execute(
      "INSERT INTO conversation_deleted_artifacts VALUES ('earlier')",
    );
    await expect(
      f.commit(async tx => {
        await tx.execute("DELETE FROM symptom_summary_runs WHERE id='removed'");
        await tx.execute("INSERT INTO symptom_summary_runs VALUES ('new')");
        await tx.execute(
          "INSERT INTO conversation_deleted_artifacts VALUES ('current')",
        );
      }),
    ).resolves.toEqual({
      summaries: new Set(['removed']),
      artifacts: new Set(['current']),
    });
    expect(f.counts).toEqual({
      catalog: 2,
      summaries: 2,
      artifactMark: 1,
      artifacts: 1,
    });
  } finally {
    f.close();
  }
});

test('a missing table is not an authoritative empty snapshot and still uses the old recheck', async () => {
  const f = await fixture({ summaryExists: false });
  try {
    await expect(
      f.commit(async tx => {
        await tx.execute('CREATE TABLE symptom_summary_runs (id TEXT)');
        await tx.execute("INSERT INTO symptom_summary_runs VALUES ('new')");
      }),
    ).resolves.toEqual({ summaries: new Set(), artifacts: new Set() });
    expect(f.counts).toEqual({
      catalog: 2,
      summaries: 1,
      artifactMark: 1,
      artifacts: 1,
    });
  } finally {
    f.close();
  }
});

test('an unreadable before snapshot remains unknown instead of passing as empty', async () => {
  const f = await fixture();
  try {
    f.failSummaryRead();
    await expect(
      f.commit(async tx => {
        await tx.execute(
          "INSERT INTO conversation_deleted_artifacts VALUES ('current')",
        );
      }),
    ).resolves.toEqual({ summaries: undefined, artifacts: undefined });
    expect(f.counts.artifacts).toBe(0);
  } finally {
    f.close();
  }
});

test('exact withdrawal keeps a missing Summary before-snapshot unknown without losing a known artifact', async () => {
  const f = await fixture({ summaryExists: false, exact: true });
  try {
    await expect(
      f.commit(async tx => {
        await tx.execute('CREATE TABLE symptom_summary_runs (id TEXT)');
        await tx.execute("INSERT INTO symptom_summary_runs VALUES ('added')");
        await tx.execute(
          "INSERT INTO conversation_deleted_artifacts VALUES ('removed')",
        );
      }),
    ).resolves.toEqual({
      summaries: undefined,
      artifacts: new Set(['removed']),
    });
  } finally {
    f.close();
  }
});

test('exact withdrawal keeps a newly installed artifact journal unknown without losing a proved Summary removal', async () => {
  const f = await fixture({ artifactExists: false, exact: true });
  try {
    await f.database.execute(
      "INSERT INTO symptom_summary_runs VALUES ('removed')",
    );
    await expect(
      f.commit(async tx => {
        await tx.execute("DELETE FROM symptom_summary_runs WHERE id='removed'");
        await tx.execute(
          'CREATE TABLE conversation_deleted_artifacts (id TEXT)',
        );
        await tx.execute(
          "INSERT INTO conversation_deleted_artifacts VALUES ('unknown-before')",
        );
      }),
    ).resolves.toEqual({
      summaries: new Set(['removed']),
      artifacts: undefined,
    });
  } finally {
    f.close();
  }
});
