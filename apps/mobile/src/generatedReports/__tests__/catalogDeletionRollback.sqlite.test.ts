import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { listGeneratedReports } from '../catalog';
import { protectedConversationCatalogRemoval } from '../protectedConversationCatalogRemoval';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import {
  sourceDeletionDetailsInDispatch,
  subscribeLocalSourceDeletion,
  type SourceDeletionDetails,
} from '../../storage/localDataClearEvents';

test.each(['rollback', 'lookup unavailable'] as const)(
  'a protected catalog selection with %s never publishes an exact withdrawal',
  async mode => {
    const f = await setup();
    let fault = false;
    const database = guardedNativeDatabase({
      ...f.db,
      transaction(operation) {
        return f.db.transaction(async tx => {
          const result = await operation({
            ...tx,
            execute(query, params) {
              if (
                fault &&
                mode === 'lookup unavailable' &&
                query.includes('SELECT a.id FROM conversation_artifacts a')
              )
                return Promise.reject(
                  new Error('Synthetic receipt unavailable'),
                );
              return tx.execute(query, params);
            },
          });
          if (fault && mode === 'rollback')
            throw new Error('Synthetic rollback');
          return result;
        });
      },
    });
    const receipts: (SourceDeletionDetails | undefined)[] = [];
    const stop = subscribeLocalSourceDeletion(() => {
      receipts.push(sourceDeletionDetailsInDispatch());
    }, 'local');
    try {
      const artifactId = 'synthetic-catalog-target';
      await f.save(artifactId, { entryIntent: 'possibilities' });
      const row = (await listGeneratedReports(database, undefined, true)).find(
        item => item.id === artifactId,
      );
      if (!row) throw new Error('Missing synthetic catalog item');
      const remove = await protectedConversationCatalogRemoval(
        database,
        owner => owner === database,
      )(row, new AbortController().signal, () => true);
      if (!remove) throw new Error('Missing synthetic catalog authority');
      fault = true;
      if (mode === 'rollback') {
        await expect(remove()).rejects.toThrow('Synthetic rollback');
        expect(receipts).toEqual([]);
        expect(await f.storage.read(artifactId)).not.toBeNull();
      } else {
        await expect(remove()).resolves.toBe(true);
        expect(receipts).toEqual([undefined]);
        expect(await f.storage.read(artifactId)).toBeNull();
      }
    } finally {
      stop();
      f.close();
    }
  },
);
