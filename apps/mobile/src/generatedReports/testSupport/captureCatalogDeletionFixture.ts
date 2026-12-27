import type { SqlDatabase } from '@orot/storage';
import { protectedDatabaseOwnerIdentity } from '../../storage/protectedReadEpoch';
import {
  sourceDeletionDetailsInDispatch,
  subscribeLocalSourceDeletion,
  type SourceDeletionDetails,
} from '../../storage/localDataClearEvents';

export function captureCatalogDeletionFixture() {
  let receipt: SourceDeletionDetails | undefined;
  let count = 0;
  const stop = subscribeLocalSourceDeletion(() => {
    count++;
    receipt = sourceDeletionDetailsInDispatch();
  }, 'local');
  return {
    stop,
    expectCatalog(database: SqlDatabase, key: string) {
      expect(count).toBe(1);
      const owner = protectedDatabaseOwnerIdentity(database);
      expect(owner).toBeDefined();
      expect(receipt?.databaseOwner).toBe(owner);
      const [kind, id] = key.split(':');
      if (!id) throw new Error('Missing synthetic catalog identity');
      expect(receipt).toMatchObject({
        catalogRemoval: true,
        scopedDerivedDeletion: {
          invalidatedArtifactIds: expect.any(Set),
          visitQuestionIds:
            kind === 'visit'
              ? new Set(['question-1', 'question-2'])
              : undefined,
        },
        summaryIds: new Set(kind === 'summary' ? [id] : []),
        artifactIds: new Set(kind === 'conversation' ? [id] : []),
      });
      const scoped = receipt?.scopedDerivedDeletion;
      expect(scoped?.invalidatedArtifactIds?.has('unrelated-kept')).toBe(false);
      receipt = undefined;
      count = 0;
    },
    /** Only the chosen report is reported as removed, not what was built on it. */
    expectKept(database: SqlDatabase, root: string, shown: string) {
      expect(count).toBe(1);
      const owner = protectedDatabaseOwnerIdentity(database);
      expect(owner).toBeDefined();
      expect(receipt?.databaseOwner).toBe(owner);
      expect(receipt).toMatchObject({
        catalogRemoval: true,
        removedCatalogArtifactId: root,
      });
      expect(receipt?.artifactIds?.has(root)).toBe(true);
      expect(
        receipt?.artifactIds?.has(shown) ||
          receipt?.scopedDerivedDeletion?.invalidatedArtifactIds?.has(shown),
      ).toBeFalsy();
    },
  };
}
