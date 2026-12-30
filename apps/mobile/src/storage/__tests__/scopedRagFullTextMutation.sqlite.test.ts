import { SqlCipherRagFullTextSearchStore } from '../ragFullTextSearch';
import {
  arm,
  check,
  fixture,
  inside,
  observation,
  outside,
} from '../testSupport/scopedMutationWitnessFixture';
import { executeStockRagFts } from '../scopedRagFts';
import { chunk } from '../testSupport/vectorStore';

test('actual owned temporary lexical search does not retire unrelated source proof', async () => {
  const f = await fixture();
  try {
    const a = await arm(f.database);
    expect(await check(a, f.database)).toBe('current');
    const sample = async () =>
      (
        await f.database.execute(
          'SELECT total_changes() AS local, accounted FROM temp.orot_scope_meta',
        )
      ).rows;
    const before = await sample();
    const search = new SqlCipherRagFullTextSearchStore(f.database);
    const match = {
      ...chunk('synthetic-match'),
      text: 'synthetic lexical term',
    };
    const other = { ...chunk('synthetic-other'), text: 'different record' };
    expect(await search.search('lexical', [match, other], 5)).toEqual([
      { chunkId: match.id },
    ]);
    const after = await sample();
    const temporary = await f.database.execute(
      "SELECT name FROM sqlite_temp_master WHERE name GLOB 'rag_fts_query_*'",
    );
    expect(temporary.rows).toEqual([]);
    expect({
      status: await check(a, f.database),
      exactAccounting:
        Number(after[0]?.local) - Number(before[0]?.local) ===
        Number(after[0]?.accounted) - Number(before[0]?.accounted),
    }).toEqual({ status: 'current', exactAccounting: true });
    await a.witness.dispose();
  } finally {
    f.close();
  }
});

test('multi-batch stock search preserves both scopes and true subsequent ABA', async () => {
  const f = await fixture();
  try {
    const a = await arm(f.database);
    const b = await arm(f.database);
    await f.repository.put(
      'health_observation',
      observation(outside.id, outside.effectiveAt, 90),
    );
    const docs = Array.from({ length: 65 }, (_, index) => ({
      ...chunk(`synthetic-${index}`),
      text: index === 64 ? 'unique lexical match' : 'other record',
    }));
    const search = new SqlCipherRagFullTextSearchStore(f.database);
    expect(await search.search('lexical', docs, 3)).toEqual([
      { chunkId: docs[64]!.id },
    ]);
    expect(await check(a, f.database)).toBe('current');
    expect(await check(b, f.database)).toBe('current');
    await f.repository.put(
      'health_observation',
      observation(inside.id, inside.effectiveAt, 91),
    );
    await f.repository.put('health_observation', inside);
    expect(await f.repository.get('health_observation', inside.id)).toEqual(
      inside,
    );
    expect(await check(a, f.database)).toBe('changed');
    expect(await check(b, f.database)).toBe('changed');
    await a.witness.dispose();
    await b.witness.dispose();
  } finally {
    f.close();
  }
});

test('ordinary lookalike FTS SQL cannot credit its shadow writes', async () => {
  const f = await fixture();
  try {
    const a = await arm(f.database);
    await f.database.transaction(async tx => {
      await tx.execute(
        "CREATE VIRTUAL TABLE temp.rag_fts_query_987654 USING fts5(chunk_id UNINDEXED, body, tokenize = 'unicode61')",
      );
      await tx.execute(
        'INSERT INTO temp.rag_fts_query_987654 (chunk_id,body) VALUES (?,?)',
        ['synthetic', 'lexical'],
      );
      expect(
        (
          await tx.execute(
            'SELECT chunk_id FROM temp.rag_fts_query_987654 WHERE body MATCH ?',
            ['lexical'],
          )
        ).rows,
      ).toEqual([{ chunk_id: 'synthetic' }]);
      await tx.execute('DROP TABLE IF EXISTS temp.rag_fts_query_987654');
    });
    expect(await check(a, f.database)).toBe('unavailable');
    await a.witness.dispose();
  } finally {
    f.close();
  }
});

test('another actual transaction statement cannot be hidden inside a fixed FTS credit', async () => {
  const f = await fixture();
  try {
    const a = await arm(f.database);
    await f.database.transaction(async tx => {
      await executeStockRagFts(tx, { kind: 'create', id: 987653 });
      await Promise.all([
        executeStockRagFts(tx, {
          kind: 'insert',
          id: 987653,
          values: ['synthetic', 'lexical'],
        }),
        tx.execute('UPDATE health_observations SET effective_at=? WHERE id=?', [
          outside.effectiveAt,
          inside.id,
        ]),
      ]);
      await executeStockRagFts(tx, { kind: 'drop', id: 987653 });
    });
    expect(await check(a, f.database)).not.toBe('current');
    await a.witness.dispose();
  } finally {
    f.close();
  }
});

test('actual stock rollback does not credit a cancelled FTS query and fresh search works', async () => {
  const f = await fixture();
  try {
    const a = await arm(f.database);
    const controller = new AbortController();
    f.hooks.afterStatement = sql => {
      if (sql.startsWith('INSERT INTO temp.rag_fts_query_')) controller.abort();
    };
    const search = new SqlCipherRagFullTextSearchStore(f.database);
    const docs = [{ ...chunk('synthetic'), text: 'lexical' }];
    await expect(
      search.search('lexical', docs, 3, controller.signal),
    ).rejects.toThrow('Full-text search was cancelled.');
    delete f.hooks.afterStatement;
    expect(
      (
        await f.database.execute(
          "SELECT name FROM sqlite_temp_master WHERE name GLOB 'rag_fts_query_*'",
        )
      ).rows,
    ).toEqual([]);
    expect(await check(a, f.database)).toBe('unavailable');
    await a.witness.dispose();
    expect(await search.search('lexical', docs, 3)).toEqual([
      { chunkId: 'synthetic' },
    ]);
  } finally {
    f.close();
  }
});

test('an already executed FTS insert is not replayed when post-proof retires', async () => {
  const f = await fixture();
  try {
    const a = await arm(f.database);
    let insertCount = 0;
    let interference: Promise<unknown> | undefined;
    await f.database.transaction(async tx => {
      await executeStockRagFts(tx, { kind: 'create', id: 987652 });
      f.hooks.afterStatement = sql => {
        if (!sql.startsWith('INSERT INTO temp.rag_fts_query_987652 ')) return;
        insertCount++;
        interference = tx.execute(
          'UPDATE health_observations SET effective_at=? WHERE id=?',
          [outside.effectiveAt, inside.id],
        );
      };
      await executeStockRagFts(tx, {
        kind: 'insert',
        id: 987652,
        values: ['synthetic', 'lexical'],
      });
      expect(interference).toBeDefined();
      await interference;
      delete f.hooks.afterStatement;
      expect(
        (
          await tx.execute(
            'SELECT chunk_id FROM temp.rag_fts_query_987652 WHERE body MATCH ?',
            ['lexical'],
          )
        ).rows,
      ).toEqual([{ chunk_id: 'synthetic' }]);
      expect(insertCount).toBe(1);
      await executeStockRagFts(tx, { kind: 'drop', id: 987652 });
    });
    expect(await check(a, f.database)).toBe('unavailable');
    await a.witness.dispose();
  } finally {
    f.close();
  }
});

test('overlapping fixed commands cannot absorb the earlier ordinary fallback', async () => {
  const f = await fixture();
  try {
    const a = await arm(f.database);
    await f.database.transaction(async tx => {
      await executeStockRagFts(tx, { kind: 'create', id: 987651 });
      const first = executeStockRagFts(tx, {
        kind: 'insert',
        id: 987651,
        values: ['first', 'lexical'],
      });
      const second = executeStockRagFts(tx, {
        kind: 'insert',
        id: 987651,
        values: ['second', 'lexical'],
      });
      await Promise.all([first, second]);
      expect(
        (
          await tx.execute(
            'SELECT chunk_id FROM temp.rag_fts_query_987651 WHERE body MATCH ? ORDER BY chunk_id',
            ['lexical'],
          )
        ).rows,
      ).toEqual([{ chunk_id: 'first' }, { chunk_id: 'second' }]);
      await executeStockRagFts(tx, { kind: 'drop', id: 987651 });
    });
    expect(await check(a, f.database)).toBe('unavailable');
    await a.witness.dispose();
  } finally {
    f.close();
  }
});
