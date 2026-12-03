import {
  createManualHistoryRepository,
  STORAGE_TABLES,
  type SqlDatabase,
} from '@orot/storage';

// Probe the local record inventory only. HealthKit authorization cannot be
// inferred from an empty read, and this query never requests Health access.
const recordTables = [
  STORAGE_TABLES.source_record.table,
  STORAGE_TABLES.encounter.table,
  STORAGE_TABLES.health_observation.table,
  STORAGE_TABLES.medication_definition.table,
  STORAGE_TABLES.medication_assertion.table,
  STORAGE_TABLES.dose_event.table,
];

export async function hasOverviewSavedRecords(database: SqlDatabase) {
  const sql = [
    ...recordTables.map(table => `SELECT 1 FROM ${table}`),
    'SELECT 1 FROM symptom_entries WHERE NOT EXISTS (SELECT 1 FROM legacy_symptom_deleted WHERE legacy_symptom_deleted.id = symptom_entries.id)',
  ].join(' UNION ALL ');
  // Read a boolean in one statement without materializing health payloads.
  const { rows } = await database.execute(`SELECT EXISTS (${sql}) AS present`);
  const present = rows[0]?.present;
  if (present !== 0 && present !== 1)
    throw new Error('Invalid record presence result.');
  // The shared evidence read filters superseded entries and conversation-only notes.
  return (
    present === 1 ||
    (await createManualHistoryRepository(database).listEvidence({ limit: 1 }))
      .length > 0
  );
}

export async function readOverviewRecordPresence(signal: AbortSignal) {
  const storage: typeof import('../../storage/secureDatabase') = require('../../storage/secureDatabase');
  const database = await storage.openLocalAgentMemoryDatabase();
  if (signal.aborted) throw new Error('Record presence read was retired.');
  const present = await hasOverviewSavedRecords(database);
  return {
    present,
    // The caller still awaits native protection before publishing this snapshot.
    isCurrent: () => storage.isCurrentLocalAgentMemoryDatabase(database),
  };
}
