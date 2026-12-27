import { runMigrations, type SqlDatabase } from '@orot/storage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { guardedNativeDatabase } from '../protectedReadEpoch';

/** Each callback runs on a new connection to one file, as each app start does. */
export async function starts(
  ...steps: ((database: SqlDatabase) => Promise<void>)[]
) {
  const directory = mkdtempSync(join(tmpdir(), 'deleted-memory-'));
  try {
    for (const step of steps) {
      const connection = createHealthEvidenceTestDatabase(
        join(directory, 'records.sqlite'),
      );
      try {
        const database = guardedNativeDatabase(connection.database);
        await runMigrations(database);
        await step(database);
      } finally {
        connection.close();
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
