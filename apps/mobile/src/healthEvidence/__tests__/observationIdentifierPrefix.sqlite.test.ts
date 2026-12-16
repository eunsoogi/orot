import { LocalEvidenceIdentifiers } from '../../aiFeatures/integration/evidenceIdentifiers';
import { runMigrations } from '@orot/storage';
import type { SqlDatabase } from '@orot/storage';
import { protectedSqlRead } from '../../storage/guardedMutationBoundary';
import { createHealthEvidenceTestDatabase } from '../testSupport/localEvidenceTestSupport';
import { findEvidenceIdentifiers } from '../evidenceIdentifierSearch';

const at = '2035-01-01T00:00:00Z';
const first = 'healthkit:heartRate:synthetic';
const second = first + ' longer';

async function seed(database: SqlDatabase, rows: number) {
  await database.execute(
    `INSERT INTO health_observations (id,effective_at,recorded_at,ingested_at,payload_json)
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<?)
    SELECT 'healthkit:heartRate:' || printf('%02d-%0*d', i%16,10+i%16,i),?,?,?, '{}' FROM n`,
    [rows, at, at, at],
  );
  for (const id of [first, second, 'heal😀 안녕 / :'])
    await database.execute(
      "INSERT INTO health_observations (id,effective_at,recorded_at,ingested_at,payload_json) VALUES (?,?,?,?,'{}')",
      [id, at, at, at],
    );
}

async function readWithPlanReceipt(
  database: SqlDatabase,
  payload: string,
  expectedSparse: boolean,
) {
  let sawObservation = false;
  const data: SqlDatabase = {
    ...database,
    async execute(sql, parameters) {
      expect(protectedSqlRead(sql)).toBe(true);
      const anchor = sql.indexOf('SELECT count(*) FROM health_observations');
      if (anchor !== -1) {
        const from = sql.lastIndexOf(
          'WITH RECURSIVE cardinality(total)',
          anchor,
        );
        const before = sql.indexOf(
          'SELECT id FROM cardinality CROSS JOIN health_observations',
          anchor,
        );
        if (from === -1 || before === -1)
          throw Error('Missing observation query');
        const start = sql.indexOf('WITH identifier_input');
        const inputEnd = sql.indexOf('SELECT id FROM (', start);
        const inputs = sql
          .slice(start, inputEnd)
          .replace('WITH ', 'WITH RECURSIVE ');
        const decisions = sql
          .slice(from, before)
          .replace('WITH RECURSIVE ', '');
        const { rows } = await database.execute(
          `SELECT * FROM (${inputs.trimEnd()}, ${decisions}
            SELECT (SELECT count(*) FROM sparse_prefix) AS sparse,
                   (SELECT count(*) FROM unfiltered) AS unfiltered)`,
          parameters,
        );
        expect(rows).toEqual([
          {
            sparse: expectedSparse ? 1 : 0,
            unfiltered: expectedSparse ? 0 : 1,
          },
        ]);
        sawObservation = true;
      }
      return database.execute(sql, parameters);
    },
  };
  const found = await findEvidenceIdentifiers(data, payload);
  expect(sawObservation).toBe(true);
  return found;
}

test.each([
  ['sparse', true],
  ['dense', false],
  ['embedded NUL', false],
  ['mixed', true],
  ['short mixed', false],
  ['sixteen prefixes', true],
  ['seventeen prefixes', false],
  ['small', false],
  ['temporary shadow', false],
  ['mixed-case NOCASE shadow', false],
  ['upper-name main table', false],
  ['noncanonical collation', false],
] as const)(
  'preserves exact observation substring policy in %s input',
  async (kind, sparse) => {
    const { database, close } = createHealthEvidenceTestDatabase();
    try {
      await runMigrations(database);
      await database.execute('PRAGMA automatic_index=OFF');
      if (kind === 'noncanonical collation') {
        await database.execute('DROP TABLE health_observations');
        await database.execute(
          'CREATE TABLE health_observations (id TEXT PRIMARY KEY COLLATE NOCASE, effective_at TEXT, recorded_at TEXT, ingested_at TEXT, payload_json TEXT)',
        );
      }
      if (kind === 'upper-name main table') {
        await database.execute(
          'ALTER TABLE health_observations RENAME TO staging_health',
        );
        await database.execute(
          'ALTER TABLE staging_health RENAME TO Health_Observations',
        );
      }
      await seed(database, kind === 'small' ? 5 : 1030);
      const extra = 'healthkit:heartRate:synthetiq';
      if (kind === 'mixed-case NOCASE shadow') {
        await database.execute(
          'CREATE TEMP TABLE Health_Observations (id TEXT PRIMARY KEY COLLATE NOCASE, effective_at TEXT, recorded_at TEXT, ingested_at TEXT, payload_json TEXT)',
        );
        await database.execute(
          'INSERT INTO temp.Health_Observations SELECT * FROM main.health_observations',
        );
        await database.execute(
          "INSERT INTO temp.Health_Observations(id,effective_at,recorded_at,ingested_at,payload_json) VALUES (?,?,?,?,'{}')",
          [extra, at, at, at],
        );
      }
      if (kind === 'temporary shadow') {
        await database.execute(
          'CREATE TEMP TABLE health_observations AS SELECT * FROM main.health_observations',
        );
      }
      if (kind === 'mixed')
        await database.execute(
          "INSERT INTO health_observations(id,effective_at,recorded_at,ingested_at,payload_json) VALUES ('은닉😀',?,?,?,'{}')",
          [at, at, at],
        );
      if (kind === 'short mixed' || kind.endsWith(' prefixes')) {
        // The last prefix must participate in both the bounded and fallback plans.
        const extraCount = kind === 'seventeen prefixes' ? 16 : 15;
        for (let index = 0; index < extraCount; index++)
          await database.execute(
            "INSERT INTO health_observations(id,effective_at,recorded_at,ingested_at,payload_json) VALUES (?,?,?,?,'{}')",
            [
              kind === 'short mixed' && !index
                ? '짧'
                : 'tes' + index.toString(16) + '-tail',
              at,
              at,
              at,
            ],
          );
      }
      const payload =
        kind === 'noncanonical collation'
          ? second.toUpperCase()
          : kind === 'mixed-case NOCASE shadow'
            ? `${'원문 · 0/'.repeat(1000)} ${first.toUpperCase()} ${extra}`
            : `${kind === 'dense' ? 'h'.repeat(4000) : '원문 · 0/'.repeat(1000)} ${second} heal😀 안녕 / : 은닉😀 짧 tese-tail tesf-tail${kind === 'embedded NUL' ? '\u0000' : ''}`;
      const found = await readWithPlanReceipt(database, payload, sparse);
      if (kind === 'sixteen prefixes') {
        // A trailing NUL forces exhaustive probes without adding any fixture ID.
        // The same set in a different order would silently renumber aliases.
        expect(found).toEqual(
          await findEvidenceIdentifiers(database, payload + '\u0000'),
        );
      }
      if (kind === 'mixed-case NOCASE shadow') {
        // Stock length-first lookup registers both rows. The registry intentionally
        // replaces exact bytes only; the first ID still consumes its original slot.
        expect(found).toEqual([first, extra]);
        const registry = new LocalEvidenceIdentifiers();
        found.forEach(id => registry.register(id));
        expect(registry.redact(payload)).toBe(
          `${'원문 · 0/'.repeat(1000)} ${first.toUpperCase()} local-id-2`,
        );
      } else if (kind === 'noncanonical collation') {
        expect(new Set(found)).toEqual(new Set([first, second]));
      } else {
        const expected = await database.execute(
          'SELECT id FROM health_observations WHERE instr(?,id)>0',
          [payload],
        );
        expect(new Set(found)).toEqual(
          new Set(expected.rows.map(row => row.id)),
        );
      }
    } finally {
      close();
    }
  },
);
