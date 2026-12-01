import { runMigrations } from '../src/migrations';
import { openEncryptedStorage } from '../src/open';
import { periodRemovalIndexDefinitions } from '../src/periodProvenanceIndexes';
import type { SqlExecutor } from '../src/sql';
import { transcriptSegment } from './localQueryTestSupport';
import {
  audioSourceRecord,
  hashB,
  join,
  mkdtempSync,
  options,
  rmSync,
  tmpdir,
} from './sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from './sqliteTestDatabase';

const source = '7';
const other = '70';
const timestamp = '2026-01-01T00:00:00.000Z';
type IndexedTable = 'health_observations' | 'symptom_entries';

async function insert(executor: SqlExecutor, table: IndexedTable, id: string, reference: unknown) {
  await executor.execute(
    `INSERT INTO ${table} (id,effective_at,recorded_at,ingested_at,payload_json) VALUES (?,?,?,?,?)`,
    [
      id,
      timestamp,
      timestamp,
      timestamp,
      JSON.stringify({ provenance: { sourceRecordIds: reference } }),
    ],
  );
}

async function planUsesIndex(executor: SqlExecutor, table: IndexedTable, index: string) {
  const schema = await executor.execute(
    'SELECT rootpage FROM sqlite_master WHERE type = ? AND name = ?',
    ['index', index],
  );
  expect(schema.rows).toHaveLength(1);
  const code = await executor.execute('EXPLAIN DELETE FROM source_records WHERE id = ?', [source]);
  const trigger = `source_records_delete_${table}_dependencies`;
  const start = code.rows.findIndex((row) => row.p4 === '-- TRIGGER ' + trigger);
  expect(start).toBeGreaterThanOrEqual(0);
  const next = code.rows.slice(start + 1).findIndex((row) => row.opcode === 'Init');
  const subprogram = code.rows.slice(start + 1, next < 0 ? undefined : start + 1 + next);
  const indexCursors = subprogram
    .filter((row) => row.opcode === 'OpenRead' && row.p2 === schema.rows[0]?.rootpage)
    .map((row) => row.p1);
  return subprogram.some((row) => row.opcode === 'SeekGE' && indexCursors.includes(row.p1));
}

describe.each<IndexedTable>(['health_observations', 'symptom_entries'])('%s', (table) => {
  test.each(['missing', 'mismatched', 'exact'] as const)(
    'physical source cascade preserves exact legacy matches and fences (%s index)',
    async (mode) => {
      const dir = mkdtempSync(join(tmpdir(), 'orot-physical-source-cascade-'));
      const path = join(dir, 'cascade.sqlite');
      const fixture = openSqliteTestDatabase(path);
      const db = fixture.database;
      try {
        const repository = await openEncryptedStorage(options(db));
        await repository.sourceRecords.create(audioSourceRecord(source));
        await repository.sourceRecords.create({ ...audioSourceRecord(other), contentHash: hashB });
        const target = transcriptSegment(source);
        const foreign = transcriptSegment(other);
        await repository.transcripts.append([target]);
        await repository.transcripts.append([foreign]);
        const deleted = [
          'bundle',
          'direct',
          'legacy-mixed',
          'legacy-object',
          'legacy-scalar',
          'segment',
        ];
        await db.transaction(async (tx) => {
          for (const [id, reference] of [
            ['direct', [source]],
            ['bundle', [target.transcriptId]],
            ['segment', [target.id]],
            ['legacy-mixed', [other, source]],
            ['legacy-number', [7]],
            ['legacy-object', { alias: source }],
            ['legacy-scalar', source],
            ['foreign', [foreign.transcriptId]],
            ['foreign-near', [other]],
            ['none', []],
            ['legacy-null', null],
          ] as const)
            await insert(tx, table, id, reference);
        });
        if (mode !== 'missing') {
          // These are existing non-authoritative indexes; migration must not require or invent them.
          const definitions = periodRemovalIndexDefinitions(table);
          for (const index of definitions) {
            await db.execute(
              mode === 'exact'
                ? index.sql.replace('CREATE INDEX ', 'CREATE INDEX IF NOT EXISTS ')
                : `CREATE INDEX ${index.name} ON ${table} (id)`,
            );
          }
          expect(await planUsesIndex(db, table, definitions[0]!.name)).toBe(mode === 'exact');
        }
        await runMigrations(db);
        const ids = async (
          tx: SqlExecutor,
          readTable: IndexedTable | 'source_deletion_tombstones',
        ) =>
          (
            await tx.execute(
              readTable === 'source_deletion_tombstones'
                ? 'SELECT source_id AS id FROM source_deletion_tombstones ORDER BY source_id'
                : `SELECT id FROM ${readTable} ORDER BY id`,
            )
          ).rows.map((row) => row.id);
        const before = await ids(db, table);
        const abort = new Error('rollback physical delete');
        const survivors = ['foreign', 'foreign-near', 'legacy-null', 'legacy-number', 'none'];
        await expect(
          db.transaction(async (tx) => {
            await tx.execute('DELETE FROM source_records WHERE id = ?', [source]);
            expect(await ids(tx, table)).toEqual(survivors);
            expect(await ids(tx, 'source_deletion_tombstones')).toEqual(
              expect.arrayContaining(deleted),
            );
            throw abort;
          }),
        ).rejects.toBe(abort);
        expect(await ids(db, table)).toEqual(before);
        expect(await ids(db, 'source_deletion_tombstones')).toEqual([]);
        expect(await repository.sourceRecords.delete(source)).toBe(true);
        const reopened = openSqliteTestDatabase(path);
        try {
          expect(await ids(reopened.database, table)).toEqual(survivors);
          expect(await ids(reopened.database, 'source_deletion_tombstones')).toEqual(
            expect.arrayContaining(deleted),
          );
          expect(
            (
              await reopened.database.execute(
                "SELECT kind FROM typed_deletion_markers WHERE marker_table = 'source_deletion_tombstones' AND source_id = 'direct'",
              )
            ).rows,
          ).toEqual([
            { kind: table === 'symptom_entries' ? 'symptom_entry' : 'health_observation' },
          ]);
        } finally {
          reopened.close();
        }
      } finally {
        fixture.close();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
