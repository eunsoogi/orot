import type { SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { openAttestedMemoryProbe } from '../attestedRecentMemoryProjection';

async function openFixture() {
  const file = openSqliteTestDatabase(':memory:');
  let calls = 0;
  const observed: SqlDatabase = {
    execute: file.database.execute,
    transaction: work =>
      file.database.transaction(tx =>
        work({
          ...tx,
          execute(sql, bindings) {
            if (sql.includes(' AS excluded')) calls++;
            return tx.execute(sql, bindings);
          },
        }),
      ),
  };
  try {
    const statements = [
      'CREATE TABLE agent_memory_records(id TEXT PRIMARY KEY, recent_created_at_ms INTEGER, recent_metadata_version INTEGER, recent_legacy_pending INTEGER)',
      'CREATE INDEX agent_memory_recent_metadata_idx ON agent_memory_records(recent_metadata_version, recent_created_at_ms DESC, id COLLATE BINARY DESC)',
      'CREATE INDEX agent_memory_legacy_pending_idx ON agent_memory_records(recent_legacy_pending)',
      'CREATE TABLE agent_memory_removed_sources(source_id TEXT PRIMARY KEY)',
      'CREATE TABLE typed_deletion_markers(marker_table TEXT, source_id TEXT, kind TEXT)',
      'CREATE TABLE memory_parent_quarantine(memory_id TEXT PRIMARY KEY)',
      'CREATE TABLE transcript_segments(id TEXT PRIMARY KEY, payload_json TEXT)',
      "CREATE INDEX transcript_segments_recent_memory_superseded_idx ON transcript_segments(CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.supersedesId') END) WHERE CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.supersedesId') END IS NOT NULL",
      "INSERT INTO agent_memory_removed_sources VALUES ('h')",
      "INSERT INTO typed_deletion_markers VALUES ('saved_agent_memory','g','reviewed_memory'),('saved_agent_memory','c','not_reviewed_memory'),('another_marker','b','reviewed_memory')",
      "INSERT INTO memory_parent_quarantine VALUES ('f')",
      "INSERT INTO transcript_segments VALUES ('superseded-e','{\"supersedesId\":\"e\"}'),('bad','not-json-d')",
    ];
    for (const sql of statements) await file.database.execute(sql);
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'])
      await file.database.execute(
        'INSERT INTO agent_memory_records VALUES (?,1000,1,0)',
        [id],
      );
    await file.database.execute(
      "INSERT INTO agent_memory_records VALUES ('older',900,1,0)",
    );
  } catch (error) {
    file.close();
    throw error;
  }
  return { file, observed, exclusionCalls: () => calls };
}

test('certifies exact exclusions for a full recent metadata slice in one SQLite lookup', async () => {
  const { file, observed, exclusionCalls } = await openFixture();
  const probe = openAttestedMemoryProbe(
    observed,
    () => true,
    new AbortController().signal,
  );
  try {
    const newerDenied = Array.from(
      { length: 13 },
      (_, index) => `denied-${String(20 - index).padStart(2, '0')}`,
    );
    for (const id of newerDenied) {
      await file.database.execute(
        'INSERT INTO agent_memory_records VALUES (?,1200,1,0)',
        [id],
      );
      await file.database.execute(
        'INSERT INTO agent_memory_removed_sources VALUES (?)',
        [id],
      );
    }
    const first = await probe.read();
    expect(first.entries.map(entry => entry.cursor.id)).toEqual([
      ...newerDenied,
      'h',
      'g',
      'f',
      'e',
      'd',
      'c',
      'b',
      'a',
    ]);
    expect(first.entries.map(entry => entry.admitted?.id)).toEqual([
      ...newerDenied.map(() => undefined),
      undefined,
      undefined,
      undefined,
      undefined,
      'd',
      'c',
      'b',
      'a',
    ]);
    expect(first.exhausted).toBe(false);
    expect(exclusionCalls()).toBe(1);
    const second = await probe.read(undefined, first.entries.at(-1)?.cursor);
    expect(second.entries.map(entry => entry.admitted?.id)).toEqual(['older']);
    expect(second.exhausted).toBe(true);
    expect(exclusionCalls()).toBe(2);
  } finally {
    probe.close();
    file.close();
  }
});

test('keeps malformed metadata and a retired current owner fail closed', async () => {
  const { file, observed, exclusionCalls } = await openFixture();
  let current = true;
  const probe = openAttestedMemoryProbe(
    observed,
    () => current,
    new AbortController().signal,
  );
  try {
    await file.database.execute(
      "INSERT INTO agent_memory_records VALUES ('bad-clock','not-clock',1,0)",
    );
    await expect(probe.read()).rejects.toThrow();
    expect(exclusionCalls()).toBe(0);
    await file.database.execute(
      "DELETE FROM agent_memory_records WHERE id='bad-clock'",
    );
    current = false;
    await expect(probe.read()).rejects.toThrow();
    expect(exclusionCalls()).toBe(0);
  } finally {
    probe.close();
    file.close();
  }
});
