import '../../../test-support/mocks/memoryDatabase';
import { NativeModules } from 'react-native';
import { installFingerprint } from '../../storage/testSupport/vectorStore';
import {
  source,
  page,
  probes,
  beginsSetup,
  gate,
  openOwned,
} from '../testSupport/rankedVectorReadSchemaFixture';

jest.mock('../localE5NativeBackend', () => ({ localE5NativeBackend: {} }));

beforeEach(installFingerprint);

it('prepares private TEMP policy before concurrent branches and performs exact warm schema proofs without DDL', async () => {
  const store = await openOwned(['a', 'b', 'c']);
  try {
    await store.rag.index(page);
    const expected = [
      ['a', 1, 1, 3],
      ['b', 2, 2, 1.5],
    ];
    expect(await store.search()).toEqual(expected);
    expect(store.tempSetupOwners).toEqual([0]);
    store.sql.length = 0;
    store.embed.mockClear();
    expect(await store.search()).toEqual(expected);
    expect(store.embed).toHaveBeenCalledTimes(1);
    // One exact fresh-adapter proof and one for each fenced vector read.
    expect(store.sql.filter(probes)).toHaveLength(3);
    expect(store.sql.filter(beginsSetup)).toHaveLength(0);
    expect(store.tempSetupOwners).toEqual([0]);
    expect(
      store.sql.filter(
        sql =>
          /^(CREATE|DROP|ALTER|PRAGMA temp_store\s*=)/iu.test(sql) &&
          !sql.includes('rag_fts_query_'),
      ),
    ).toEqual([]);
  } finally {
    await store.owner.close();
  }
});

it('keeps vector-only punctuation queries free of unrelated TEMP initialization', async () => {
  const store = await openOwned(['a', 'b', 'c']);
  try {
    await store.rag.index(page);
    expect(await store.search('?!')).toEqual([
      ['a', null, 1, 1],
      ['b', null, 2, 0.5],
    ]);
    expect(store.tempSetupOwners).toEqual([]);
  } finally {
    await store.owner.close();
  }
});

it.each(['rollback', 'delete', 'legacy map loss'] as const)(
  'rechecks after a held write settles: %s',
  async outcome => {
    const store = await openOwned(['a', 'b', 'c']);
    const replacement = await openOwned(['c']);
    const releaseDigest = gate();
    const releaseWriter = gate();
    try {
      await store.rag.index(page);
      await replacement.rag.index([page[2]]);
      const enteredDigest = gate();
      const enteredWriter = gate();
      const queuedRead = gate();
      const digest = jest.mocked(NativeModules.OrotConsentFingerprint.sha256);
      const hash = digest.getMockImplementation()!;
      digest.mockImplementationOnce(async (text: string) => {
        enteredDigest.open();
        await releaseDigest.waiting;
        return hash(text);
      });
      const result = store.search();
      await enteredDigest.waiting;
      const writer = store.owner.database.transaction(async tx => {
        if (outcome !== 'legacy map loss')
          await tx.execute('DELETE FROM source_records WHERE id = ?', [
            source('a'),
          ]);
        if (outcome !== 'delete')
          await tx.execute('DROP TABLE rag_embedding_sources');
        enteredWriter.open();
        await releaseWriter.waiting;
        if (outcome === 'rollback') throw new Error('synthetic rollback');
      });
      const settled = writer.then(
        () => 'commit',
        (error: Error) => {
          expect(error.message).toBe('synthetic rollback');
          return 'rollback';
        },
      );
      await enteredWriter.waiting;
      const started = store.starts.length;
      store.queued(queuedRead.open);
      releaseDigest.open();
      await queuedRead.waiting;
      expect(await replacement.search()).toEqual([['c', 1, 1, 3]]);
      expect(store.starts).toHaveLength(started);
      store.queued();
      releaseWriter.open();
      expect(await settled).toBe(
        outcome === 'rollback' ? 'rollback' : 'commit',
      );
      expect(await result).toEqual(
        outcome === 'rollback'
          ? [
              ['a', 1, 1, 3],
              ['b', 2, 2, 1.5],
            ]
          : outcome === 'delete'
            ? [
                ['b', 2, 1, 2],
                ['c', null, 2, 0.5],
              ]
            : [
                ['a', 1, null, 2],
                ['b', 2, null, 1],
              ],
      );
      if (outcome === 'legacy map loss') {
        expect(
          (
            await store.owner.database.execute(
              'SELECT chunk_id FROM rag_embeddings',
            )
          ).rows,
        ).toEqual([]);
      }
      expect(await replacement.search()).toEqual([['c', 1, 1, 3]]);
    } finally {
      releaseDigest.open();
      releaseWriter.open();
      await Promise.all([store.owner.close(), replacement.owner.close()]);
    }
  },
);

it('uses stock setup when a same-named index has the wrong definition', async () => {
  const store = await openOwned(['a', 'b', 'c']);
  try {
    await store.rag.index(page);
    await store.owner.database.transaction(async tx => {
      await tx.execute('DROP INDEX rag_embedding_sources_source_idx');
      await tx.execute(
        'CREATE INDEX rag_embedding_sources_source_idx ON rag_embedding_sources (chunk_id, source_record_id)',
      );
    });
    store.sql.length = 0;
    expect(await store.search()).toEqual([
      ['a', 1, 1, 3],
      ['b', 2, 2, 1.5],
    ]);
    // Unknown index shape never receives a positive fast-path proof. The
    // original stock setup remains the only fallback.
    expect(store.sql.filter(probes)).toHaveLength(6);
    expect(store.sql.filter(beginsSetup)).toHaveLength(4);
  } finally {
    await store.owner.close();
  }
});

it('does not return a failed vector branch while the real lexical transaction is still owned', async () => {
  const store = await openOwned(['a', 'b', 'c']);
  const entered = gate();
  const release = gate();
  const failed = gate();
  let outcome: Promise<unknown> | undefined;
  try {
    await store.rag.index(page);
    store.holdAfterFtsCreate(async () => {
      entered.open();
      await release.waiting;
    });
    store.embed.mockImplementationOnce(async () => {
      await entered.waiting;
      failed.open();
      throw new Error('synthetic vector failure');
    });
    let activeAtFailure: number | undefined;
    outcome = store.search().then(
      () => {
        throw new Error('Expected vector failure');
      },
      error => {
        activeAtFailure = store.active();
        return error;
      },
    );
    await failed.waiting;
    // Allow the already signalled rejection to propagate through the actual
    // graph. No timer changes the held native transaction's release boundary.
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(activeAtFailure).toBeUndefined();
    release.open();
    expect(await outcome).toBeInstanceOf(Error);
    expect(activeAtFailure).toBe(0);
    expect(store.active()).toBe(0);
  } finally {
    release.open();
    await outcome?.catch(() => {});
    await store.owner.close();
  }
});
