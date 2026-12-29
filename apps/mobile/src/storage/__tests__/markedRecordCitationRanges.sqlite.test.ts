import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { STORAGE_TABLES } from '@orot/storage';
import { citesMarkedRecord } from '../markedRecordCitations';

test('checks marked citations on both indexed ranges without treating result links as record citations', async () => {
  const f = openSqliteTestDatabase(':memory:');
  const db = f.database;
  try {
    for (const statement of [
      'CREATE TABLE conversation_artifact_sources (artifact_id TEXT, record_kind TEXT, record_id TEXT, PRIMARY KEY(artifact_id,record_kind,record_id))',
      'CREATE TABLE conversation_voice_delivery_sources (artifact_id TEXT, record_kind TEXT, record_id TEXT)',
      'CREATE TABLE symptom_summary_sources (summary_id TEXT, record_kind TEXT, record_id TEXT)',
      'CREATE TABLE research_artifact_sources (artifact_id INTEGER, record_kind TEXT, record_id TEXT)',
      'CREATE TABLE source_deletion_tombstones (source_id TEXT PRIMARY KEY)',
      'CREATE TABLE agent_memory_removed_sources (source_id TEXT PRIMARY KEY)',
      'CREATE TABLE typed_deletion_markers (marker_table TEXT, source_id TEXT, kind TEXT, PRIMARY KEY(marker_table,source_id,kind))',
      ...[
        ...new Set([
          ...Object.values(STORAGE_TABLES).map(v => v.table),
          'manual_history_entries',
        ]),
      ].map(table => `CREATE TABLE ${table} (id TEXT PRIMARY KEY)`),
    ])
      await db.execute(statement);
    await db.execute(
      `INSERT INTO source_deletion_tombstones VALUES ('left'),('right'),('wrong-kind'),('generated'),('memory'),('boundary'),('right-boundary'),('alias')`,
    );
    await db.execute(`INSERT INTO typed_deletion_markers VALUES
      ('source_deletion_tombstones','left','appointment'),
      ('source_deletion_tombstones','right','symptom_entry'),
      ('source_deletion_tombstones','wrong-kind','appointment')`);
    await db.execute(`INSERT INTO conversation_artifact_sources VALUES
      ('left','appointment','left'),
      ('right','symptom_entry','right'),
      ('wrong-kind','symptom_entry','wrong-kind'),
      ('excluded','generated_conversation','generated'),
      ('excluded','reviewed_memory','memory'),
      ('excluded','generated_','boundary'),
      ('excluded','generated_~','right-boundary'),
      ('alias','identity','alias'),
      ('unmarked','symptom_entry','unknown')`);
    await db.execute(
      "INSERT INTO conversation_voice_delivery_sources VALUES ('voice-delivery:v','appointment','left')",
    );
    await db.execute(
      "INSERT INTO symptom_summary_sources VALUES ('s','symptom_entry','right')",
    );
    await db.execute(
      "INSERT INTO research_artifact_sources VALUES (1,'appointment','left')",
    );
    const roots = [
      'left',
      'right',
      'wrong-kind',
      'excluded',
      'alias',
      'unmarked',
      'voice-delivery:v',
      'generated_summary:s',
      'generated_research:research-1',
    ];
    const actual = await db.execute(
      `SELECT l.id FROM (SELECT value AS id FROM json_each(?)) l WHERE ${citesMarkedRecord({ research: true })} ORDER BY l.id`,
      [JSON.stringify(roots)],
    );
    expect(actual.rows.map(row => row.id)).toEqual([
      'alias',
      'generated_research:research-1',
      'generated_summary:s',
      'left',
      'right',
      'voice-delivery:v',
    ]);
    const noResearch = await db.execute(
      `SELECT l.id FROM (SELECT value AS id FROM json_each(?)) l WHERE ${citesMarkedRecord({ research: false })} ORDER BY l.id`,
      [JSON.stringify(roots)],
    );
    expect(noResearch.rows.map(row => row.id)).toEqual([
      'alias',
      'generated_summary:s',
      'left',
      'right',
      'voice-delivery:v',
    ]);
  } finally {
    f.close();
  }
});
