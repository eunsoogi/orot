import type { ScopedMutationRule } from '../scopedRecordMutationWitness';
import {
  arm,
  check,
  fixture,
} from '../testSupport/scopedMutationWitnessFixture';

const mark = 'typed_deletion_markers';
const stale = 'transcript_artifact_staleness';
const compositeRules: ScopedMutationRule[] = [
  {
    table: mark,
    kind: 'relevant',
    parameters: ['inside'],
    matches: (row, bind) => `${row}.source_id=${bind(0)}`,
  },
  {
    table: stale,
    kind: 'relevant',
    parameters: ['inside'],
    matches: (row, bind) => `${row}.artifact_id=${bind(0)}`,
  },
];

test.each([
  'marker outside',
  'marker ABA',
  'staleness outside',
  'staleness ABA',
  'other connection',
] as const)('canonical composite key witnesses %s', async mode => {
  const f = await fixture();
  try {
    // Exact canonical schema definitions from storage/deletionMarks and
    // transcriptEvidenceMigrations; no synthetic alternate primary key.
    await f.database.execute(
      'CREATE TABLE IF NOT EXISTS typed_deletion_markers (marker_table TEXT NOT NULL, source_id TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY (marker_table, source_id, kind))',
    );
    await f.database.execute(
      'CREATE TABLE IF NOT EXISTS transcript_artifact_staleness (transcript_id TEXT NOT NULL, artifact_kind TEXT NOT NULL, artifact_id TEXT NOT NULL, superseded_segment_id TEXT NOT NULL, current_segment_id TEXT NOT NULL, invalidated_at TEXT NOT NULL, PRIMARY KEY (artifact_kind, artifact_id, current_segment_id))',
    );
    await f.database.execute(
      'CREATE INDEX IF NOT EXISTS transcript_artifact_staleness_transcript_idx ON transcript_artifact_staleness (transcript_id, artifact_kind, artifact_id)',
    );
    const a = await arm(f.database, compositeRules);
    const inside = mode.endsWith('ABA');
    const id = inside ? 'inside' : 'outside';
    if (mode.startsWith('marker')) {
      await f.database.execute(
        'INSERT INTO typed_deletion_markers VALUES (?,?,?)',
        ['saved_agent_memory', id, 'reviewed_memory'],
      );
      await f.database.execute(
        'UPDATE typed_deletion_markers SET kind=? WHERE source_id=?',
        ['health_observation', id],
      );
      await f.database.execute(
        'DELETE FROM typed_deletion_markers WHERE source_id=?',
        [id],
      );
    } else if (mode.startsWith('staleness')) {
      await f.database.execute(
        'INSERT OR IGNORE INTO transcript_artifact_staleness VALUES (?,?,?,?,?,?)',
        ['transcript', 'health_observation', id, 'v1', 'v2', '2035-01-01'],
      );
      await f.database.execute(
        'UPDATE transcript_artifact_staleness SET current_segment_id=? WHERE artifact_id=?',
        ['v3', id],
      );
      await f.database.execute(
        'DELETE FROM transcript_artifact_staleness WHERE artifact_id=?',
        [id],
      );
    } else {
      f.sibling.exec(
        "INSERT INTO typed_deletion_markers VALUES ('saved_agent_memory','outside','reviewed_memory')",
      );
      f.sibling.exec(
        "DELETE FROM typed_deletion_markers WHERE source_id='outside'",
      );
    }
    expect(
      (await f.database.execute('SELECT * FROM typed_deletion_markers')).rows,
    ).toEqual([]);
    expect(
      (await f.database.execute('SELECT * FROM transcript_artifact_staleness'))
        .rows,
    ).toEqual([]);
    expect(await check(a, f.database)).toBe(
      inside
        ? 'changed'
        : mode === 'other connection'
          ? 'unavailable'
          : 'current',
    );
    await a.witness.dispose();
  } finally {
    f.close();
  }
});

const day = '2035-01-01';
const countRules: ScopedMutationRule[] = [
  {
    table: 'source_records',
    kind: 'relevant',
    parameters: [day],
    matches: (row, bind) =>
      `${row}.effective_at LIKE ${bind(0)}||'%' AND json_extract(${row}.payload_json,'$.sourceKind')='medical_document'`,
    membership: [
      (row, bind) =>
        `${row}.effective_at NOT LIKE ${bind(0)}||'%' AND json_extract(${row}.payload_json,'$.sourceKind')='medical_document'`,
      (row, bind) =>
        `${row}.effective_at LIKE ${bind(0)}||'%' AND json_extract(${row}.payload_json,'$.sourceKind')='audio_recording'`,
    ],
  },
];
test.each([
  'outside body',
  'outside upsert',
  'outside count ABA',
  'cohort switch ABA',
  'content edit',
  'unrelated body',
  'unknown cohort',
] as const)('independent count cohorts distinguish actual %s', async mode => {
  const f = await fixture();
  try {
    await f.database.execute(
      'CREATE TABLE source_records (id TEXT PRIMARY KEY NOT NULL, effective_at TEXT NOT NULL, recorded_at TEXT NOT NULL, ingested_at TEXT NOT NULL, payload_json TEXT NOT NULL CHECK (json_valid(payload_json)))',
    );
    const outside = '2035-01-02';
    const payload = (sourceKind: string, body: string) =>
      JSON.stringify({ sourceKind, body });
    const seed = async (id: string, at: string, kind: string, body: string) =>
      f.database.execute(
        'INSERT INTO source_records VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET effective_at=excluded.effective_at,recorded_at=excluded.recorded_at,ingested_at=excluded.ingested_at,payload_json=excluded.payload_json',
        [id, at, at, at, payload(kind, body)],
      );
    await seed('outside', outside, 'medical_document', 'old');
    await seed('inside', day, 'medical_document', 'old');
    await seed('unrelated', outside, 'photo', 'old');
    const a = await arm(f.database, countRules);
    if (mode === 'outside body')
      await f.database.execute(
        'UPDATE source_records SET payload_json=? WHERE id=?',
        [payload('medical_document', 'new'), 'outside'],
      );
    if (mode === 'outside upsert')
      await seed('outside', outside, 'medical_document', 'new');
    if (mode === 'outside count ABA') {
      await seed('added', outside, 'medical_document', 'temporary');
      await f.database.execute("DELETE FROM source_records WHERE id='added'");
    }
    if (mode === 'cohort switch ABA') {
      await seed('outside', day, 'audio_recording', 'old');
      await seed('outside', outside, 'medical_document', 'old');
    }
    if (mode === 'content edit')
      await seed('inside', day, 'medical_document', 'new');
    if (mode === 'unrelated body')
      await seed('unrelated', outside, 'photo', 'new');
    if (mode === 'unknown cohort')
      await f.database.execute(
        "UPDATE source_records SET payload_json='{}' WHERE id='outside'",
      );
    expect(await check(a, f.database)).toBe(
      ['outside body', 'outside upsert', 'unrelated body'].includes(mode)
        ? 'current'
        : 'changed',
    );
    if (mode.endsWith('ABA'))
      expect(
        (
          await f.database.execute(
            "SELECT effective_at,payload_json FROM source_records WHERE id='outside'",
          )
        ).rows,
      ).toEqual([
        {
          effective_at: outside,
          payload_json: payload('medical_document', 'old'),
        },
      ]);
    expect(
      (await f.database.execute('SELECT id FROM source_records ORDER BY id'))
        .rows,
    ).toEqual([{ id: 'inside' }, { id: 'outside' }, { id: 'unrelated' }]);
    await a.witness.dispose();
  } finally {
    f.close();
  }
});

test('unsupported implicit replacement and alternate collation cannot certify outside', async () => {
  const f = await fixture();
  try {
    await f.database.execute(
      'CREATE TABLE unsafe_key (id TEXT PRIMARY KEY, included INTEGER NOT NULL, UNIQUE(id COLLATE NOCASE) ON CONFLICT REPLACE)',
    );
    await f.database.execute("INSERT INTO unsafe_key VALUES ('A',1)");
    const a = await arm(f.database, [
      {
        table: 'unsafe_key',
        kind: 'relevant',
        parameters: [],
        matches: row => `${row}.included=1`,
      },
    ]);
    await f.database.execute("INSERT INTO unsafe_key VALUES ('a',0)");
    expect(
      (await f.database.execute('SELECT id,included FROM unsafe_key')).rows,
    ).toEqual([{ id: 'a', included: 0 }]);
    expect(await check(a, f.database)).not.toBe('current');
    await a.witness.dispose();
  } finally {
    f.close();
  }
});
