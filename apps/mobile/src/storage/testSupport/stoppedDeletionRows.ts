import type { SqlDatabase } from '@orot/storage';
import { attachReadableRecordList } from '../readableRecordList';
import { noteStoppedDeletions } from '../stoppedSourceDeletions';

/** Marks rows as the app does when it finds their stopped deletion, for a
 * screen test without a database. */
export async function stopDeletionOf(...rows: { readonly id: string }[]) {
  const execute = async () => ({
    rows: rows.map(({ id }) => ({ id, source_kind: 'synthetic' })),
  });
  await noteStoppedDeletions(
    attachReadableRecordList(
      {} as never,
      { execute } as unknown as SqlDatabase,
    ),
    rows,
  );
}
