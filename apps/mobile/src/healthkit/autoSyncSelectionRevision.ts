import { resumeHealthImports } from './healthImportRetirement';

interface SelectionRevision {
  stamp: object;
  readonly pending: Set<Promise<void>>;
}

const revisions = new WeakMap<object, SelectionRevision>();

/** These markers are owned by the exact app repository. The stable startup
 * path keeps its one marker read per category; only an overlapping write
 * invalidates a snapshot. This grants no new native read permission. */
export function autoSyncSelectionRevision(repository: object) {
  return revisions.get(repository);
}

export async function commitAutoSyncSelection(
  repository: object,
  save: () => Promise<void>,
): Promise<void> {
  let revision = revisions.get(repository);
  if (!revision) {
    revision = { stamp: {}, pending: new Set() };
    revisions.set(repository, revision);
  }
  revision.stamp = {};
  const operation = Promise.resolve().then(save);
  revision.pending.add(operation);
  try {
    await operation;
    resumeHealthImports();
  } finally {
    revision.pending.delete(operation);
    revision.stamp = {};
  }
}
