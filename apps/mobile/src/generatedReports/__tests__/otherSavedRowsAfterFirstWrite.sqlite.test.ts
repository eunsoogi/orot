import {
  createManualHistoryRepository,
  createRecordRepository,
} from '@orot/storage';
import { NativeModules } from 'react-native';
import { ensureStepEndIndex } from '../../healthEvidence/healthContext/stepEndIndex';
import { openRecentSavedRow } from '../../routes/openRecentSavedRow';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { registerResume } from '../../storage/testSupport/firstSchemaWrites';
import { withSavedReports } from '../../storage/testSupport/savedReportsOverOneRecord';
import { summaryCatalogRevisions } from '../../storage/summaryCatalogRevisions';
import type { SqlDatabase } from '@orot/storage';
import { readProtectedRecentMaterialPage } from '../certifiedRecentMaterialPage';

const at = '2026-10-06T00:00:00.000Z';
const memoryId = 'synthetic-agent-memory';
const noteId = 'conversation-local-memory:synthetic-note';

/** One row for each list that also reads SQLite's schema number. */
async function saveRows(database: SqlDatabase) {
  await new SqlCipherAgentMemoryStorage(database).append({
    id: memoryId,
    text: 'Synthetic memory',
    vector: new Float32Array([1]),
    tags: [],
    entities: [],
    importance: 0.5,
    createdAt: Date.parse(at),
    reinforcements: 0,
    meta: {
      memoryKey: memoryId,
      kind: 'preference',
      provenance: { sourceIds: [], reviewState: 'user_confirmed' },
    },
  });
  await createManualHistoryRepository(database, {
    createId: () => noteId,
    clock: () => at,
  }).create({
    kind: 'note',
    title: 'Synthetic note',
    details: 'Synthetic body',
    effectiveDate: { status: 'unknown' },
  });
  await database.execute(
    'INSERT INTO visit_questions(id,effective_at,recorded_at,ingested_at,payload_json) VALUES (?,?,?,?,?)',
    [
      'question',
      at,
      at,
      at,
      JSON.stringify({ id: 'question', appointmentId: 'visit' }),
    ],
  );
  // A summary saved before the revision ledger existed has no entry in it.
  await database.execute(
    `DELETE FROM ${summaryCatalogRevisions} WHERE summary_id='health-summary'`,
  );
}

const keys = {
  memory: `memory:agent:${memoryId}`,
  note: `memory:${noteId}`,
  legacySummary: 'summary:health-summary',
  visit: 'visit:visit',
};

test.each([
  [
    'the first interrupted turn',
    registerResume,
    { memory: true, note: true, legacySummary: true, visit: true },
  ],
  [
    'the step index after the first display',
    (database: SqlDatabase) => ensureStepEndIndex(database, () => true),
    { memory: true, note: true, legacySummary: true, visit: true },
  ],
  [
    // Shows which rows still depend on startup having created everything.
    'a table that startup does not create',
    (database: SqlDatabase) =>
      database.execute('CREATE TABLE synthetic_later (id TEXT)'),
    { memory: false, note: false, legacySummary: false, visit: true },
  ],
])('saved rows listed before %s open as expected', (_name, write, expected) =>
  withSavedReports(
    async () => {},
    async ({ database }) => {
      const prior = NativeModules.ConversationExecutionModule;
      NativeModules.ConversationExecutionModule = {
        encounterProtectedDataGeneration: async () =>
          '00000000-0000-4000-8000-000000000001',
      };
      try {
        await completeCanonicalLocalStorageSetup(
          database,
          createRecordRepository(database),
          () => true,
        );
        await saveRows(database);
        const owner = { database, isCurrent: () => true };
        let page = await readProtectedRecentMaterialPage(owner, undefined, {
          signal: new AbortController().signal,
          isCurrent: () => true,
        });
        while (page.kind === 'pending') page = await page.advance();
        const { rows } = page;
        await write(database);
        const opened: Record<string, boolean> = {};
        for (const [name, key] of Object.entries(keys)) {
          const row = rows.find(item => item.key === key);
          if (!row)
            throw new Error(`Missing ${key} in ${rows.map(r => r.key)}`);
          const select = jest.fn();
          await openRecentSavedRow(
            row,
            select,
            () => true,
            () => undefined,
            jest.fn(),
          );
          opened[name] = select.mock.calls.length === 1;
        }
        expect(opened).toEqual(expected);
      } finally {
        NativeModules.ConversationExecutionModule = prior;
      }
    },
  ),
);
