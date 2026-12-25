import { createRecordRepository } from '@orot/storage';
import { installAgentMemorySchema } from '../../../storage/agentMemorySchema';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { prepareReportDatabase } from './dailyReportFailureStageFixtures';

/** Synthetic UTC instant in January 2035, the fixed month the selected
 * pattern SQLite tests seed their records into. */
export const syntheticJanuaryInstant = (day: number, time: string) =>
  `2035-01-${String(day).padStart(2, '0')}T${time}:00Z`;

/**
 * Opens the encrypted final-save SQLite fixture with the report schema and
 * the memory-only temp store ready, as every selected pattern reader test
 * needs before it seeds synthetic records. The caller closes `sqlite`.
 */
export async function openSelectedPatternDatabase() {
  const sqlite = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(sqlite.database);
    // The app has its deletion marks before any read.
    await sqlite.database.transaction(installAgentMemorySchema);
    await initializeMemoryOnlyTempStore(sqlite.database);
    return { sqlite, repository: createRecordRepository(sqlite.database) };
  } catch (error) {
    sqlite.close();
    throw error;
  }
}
