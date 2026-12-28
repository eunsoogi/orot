import { runMigrations, type SqlDatabase } from '@orot/storage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { guardedNativeDatabase } from '../protectedReadEpoch';

/** Each callback runs on a new connection to one file, as each app start does.
 * With `failAt`, a write in a transaction that contains this text fails from
 * then on, as on a full disk. */
export async function starts(
  ...steps: ((
    database: SqlDatabase,
    failAt: (text: string) => void,
  ) => Promise<void>)[]
) {
  const directory = mkdtempSync(join(tmpdir(), 'deleted-memory-'));
  try {
    for (const step of steps) {
      const connection = createHealthEvidenceTestDatabase(
        join(directory, 'records.sqlite'),
      );
      try {
        let failing: string | undefined;
        const native = connection.database;
        const database = guardedNativeDatabase({
          ...native,
          transaction: work =>
            native.transaction(tx =>
              work({
                ...tx,
                async execute(query, bindings) {
                  if (failing && query.includes(failing))
                    throw new Error('database or disk is full');
                  return tx.execute(query, bindings);
                },
              }),
            ),
        });
        await runMigrations(database);
        await step(database, text => {
          failing = text;
        });
      } finally {
        connection.close();
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
