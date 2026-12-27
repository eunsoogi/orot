import '../../../test-support/mocks/conversationExecution';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { officialVisitPeriodAvailable } from '../legacyOfficialVisitPeriodQuarantine';
import { legacyVisitPeriodAvailable } from '../legacyVisitPeriodQuarantine';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';

const conversations = ['typed', 'legacy'];
const lateTables = [
  'memory_parent_quarantine',
  'visit_period_policy',
  'official_visit_period_policy',
  'research_artifacts',
];
/** A saved memory whose cited research result no longer exists. */
const memory = JSON.stringify({
  id: 'unverifiable-memory',
  text: 'Synthetic reviewed memory',
  vector: [1],
  tags: ['reviewed_interaction'],
  entities: [],
  importance: 0.5,
  createdAt: 1,
  reinforcements: 0,
  meta: {
    memoryKey: 'unverifiable-memory',
    kind: 'reviewed_interaction',
    provenance: {
      sourceIds: ['generated-artifact:generated_research:research-9'],
      sourceDates: [],
      reviewState: 'human_reviewed',
    },
  },
});

type Fixture = Parameters<Parameters<typeof withSavedReports>[0]>[0];
const saveMemory = async (f: Fixture) => {
  await new SqlCipherAgentMemoryStorage(f.db).listRecords();
  await f.db.execute(
    'INSERT INTO agent_memory_records(id,record_json) VALUES (?,?)',
    ['unverifiable-memory', memory],
  );
};
const launch = (database: SqlDatabase) =>
  completeCanonicalLocalStorageSetup(
    database,
    createRecordRepository(database),
    () => true,
  );
const cookie = async (database: SqlDatabase) =>
  (await database.execute('PRAGMA schema_version')).rows[0]?.schema_version;
const bodies = async (database: SqlDatabase) =>
  (
    await database.execute(
      `SELECT id, result_json AS body FROM conversation_artifacts
       UNION ALL SELECT id, result_json FROM symptom_summary_runs
       UNION ALL SELECT id, record_json FROM agent_memory_records ORDER BY id`,
    )
  ).rows;

const firstUses: [string, (database: SqlDatabase) => Promise<unknown>][] = [
  [
    'a saved memory with an unverifiable source',
    async database => {
      const storage = new SqlCipherAgentMemoryStorage(database);
      expect(await storage.listRecords()).toEqual([]);
      expect(await storage.listUnavailableMetadata()).toHaveLength(1);
    },
  ],
  [
    'saved visit questions',
    database =>
      database.transaction(async tx => {
        await legacyVisitPeriodAvailable(tx, { id: 'question' } as never);
      }),
  ],
  [
    'an official visit question record',
    database =>
      database.transaction(async tx => {
        await officialVisitPeriodAvailable(tx, { id: 'record' } as never);
      }),
  ],
  [
    'saved research',
    database => createResearchArtifactStorage(database).currentGeneration(),
  ],
];

test.each(firstUses)(
  'reports already listed open right after the first use of %s',
  (_name, use) =>
    withSavedReports(saveMemory, async ({ database, unopened }) => {
      await launch(database);
      const before = await cookie(database);
      const reader = createGeneratedReportReader(
        database,
        {
          data: unopened,
          records: jest.fn(async () => createRecordRepository(database)),
        },
        () => true,
      );
      const listed = await reader.list();
      const saved = await bodies(database);
      await use(database);
      for (const id of conversations) {
        const row = listed.find(item => item.id === id)!;
        const detail = await reader.read(
          row,
          new AbortController().signal,
          jest.fn(),
          undefined,
          true,
        );
        expect(JSON.stringify(detail)).toContain('First');
      }
      expect(await cookie(database)).toBe(before);
      expect(await bodies(database)).toEqual(saved);
    }),
);

test('a report opens when the first quarantine precedes its listing', () =>
  withSavedReports(saveMemory, async opened => {
    await new SqlCipherAgentMemoryStorage(opened.database).listRecords();
    for (const id of conversations)
      expect(await opened.records(id)).toContain('First');
  }));

test('an earlier database gets the tables at one launch and keeps saved text', () =>
  withSavedReports(saveMemory, async ({ database }) => {
    // Earlier versions left this table to the first read that needed it.
    const { rows: triggers } = await database.execute(
      "SELECT name FROM sqlite_master WHERE type='trigger' AND instr(sql, 'memory_parent_quarantine') > 0",
    );
    for (const { name } of triggers)
      await database.execute(`DROP TRIGGER ${name}`);
    await database.execute('DROP TABLE IF EXISTS memory_parent_quarantine');
    const tables = async () =>
      (
        await database.execute(
          "SELECT name FROM sqlite_master WHERE type='table' AND name IN (SELECT value FROM json_each(?)) ORDER BY name",
          [JSON.stringify(lateTables)],
        )
      ).rows.map(row => row.name);
    const saved = await bodies(database);
    expect(await tables()).toEqual([]);
    await launch(database);
    expect(await tables()).toEqual([...lateTables].sort());
    expect(await bodies(database)).toEqual(saved);
    // The setup itself decides nothing about a saved memory.
    expect(
      (await database.execute('SELECT * FROM memory_parent_quarantine')).rows,
    ).toEqual([]);
  }));
