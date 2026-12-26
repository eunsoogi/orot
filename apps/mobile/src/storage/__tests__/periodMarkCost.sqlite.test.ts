import { localQueryTimestampKey } from '@orot/storage';
import { openCanonicalRecentCatalogFixture } from '../../generatedReports/testSupport/recentRecordsIndexedFixture';
import { writeAgentMemoryDeletionMarkers } from '../agentMemoryDeletionMarkers';
import { commitAgentMemoryWrites } from '../agentMemoryStorageWrites';
import { setupConversationArtifactSchema } from '../conversationArtifactSchema';

type Fixture = Awaited<ReturnType<typeof openCanonicalRecentCatalogFixture>>;
const at = '2026-10-02T00:00:00.000Z';
const first = 'agent_memory_removed_sources';
const followers =
  "type = 'trigger' AND name GLOB 'period_record_source_marked_*'";

async function withFixture(work: (f: Fixture) => Promise<void>) {
  const f = await openCanonicalRecentCatalogFixture();
  try {
    await work(f);
  } finally {
    f.close();
  }
}
const read = async ({ database }: Fixture, sql: string) =>
  (await database.execute(sql)).rows;
const triggers = (f: Fixture) =>
  read(
    f,
    `SELECT name, sql FROM sqlite_master WHERE ${followers} ORDER BY name`,
  );
const marks = (f: Fixture) =>
  read(f, 'SELECT * FROM saved_period_record_marks ORDER BY 1, 2');

/** SQLite compiles every trigger that a statement can reach, also one whose
 * condition is false, and the app compiles each write again (#4753). */
test('a write to a saved result does not compile the marks of a stopped deletion', () =>
  withFixture(async f => {
    const writes = {
      'save a summary':
        "INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES ('a', '', '', '{}')",
      'save an answer':
        "INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES ('a', 's', '', '{}')",
      'save a question':
        "INSERT INTO visit_questions (id, recorded_at, effective_at, ingested_at, payload_json) VALUES ('a', '', '', '', '{}')",
      'save the period of a question':
        "INSERT INTO visit_question_periods VALUES ('a', 'sleep', '', '', '')",
      'save a note':
        "INSERT INTO manual_history_entries (id, entry_kind, date_known, recorded_at, ingested_at, payload_json) VALUES ('a', 'note', 0, '', '', '{}')",
      'edit an answer': "UPDATE conversation_artifacts SET result_json = '{}'",
      'edit a question': "UPDATE visit_questions SET payload_json = '{}'",
      'delete a summary': 'DELETE FROM symptom_summary_runs',
      'delete an answer': 'DELETE FROM conversation_artifacts',
      'delete a question': 'DELETE FROM visit_questions',
      'delete a health record': 'DELETE FROM health_observations',
      'mark a source': `INSERT INTO ${first} (source_id) VALUES ('a')`,
    };
    const lengths = async () => {
      const found: Record<string, number> = {};
      for (const [name, sql] of Object.entries(writes))
        found[name] = (await read(f, `EXPLAIN ${sql}`)).length;
      return found;
    };
    const installed = await triggers(f);
    expect(installed.length).toBeGreaterThan(2);
    const now = await lengths();
    for (const { name } of installed)
      await f.database.execute(`DROP TRIGGER ${name}`);
    expect(now).toEqual(await lengths());
  }));

const ids = ['one', 'two', 'generated-artifact:generated_summary:x', 'three'];
const kinds = new Map(ids.map(id => [id, ['health_observation']]));
/** One question for each record, over a period that holds only this record. */
async function saveQuestions({ database }: Fixture) {
  for (const [day, id] of ['one', 'two', 'three', 'kept'].entries()) {
    const time = `2026-10-0${day + 1}T12:00:00.000Z`;
    await database.execute(
      'INSERT INTO health_observations (id, recorded_at, effective_at, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
      [
        ...[id, time, time, at],
        JSON.stringify({
          ...{ id, concept: 'heart_rate', observationKind: 'measurement' },
          value: { kind: 'quantity', amount: 75, unit: 'count/min' },
          provenance: { sourceRecordIds: [] },
        }),
      ],
    );
    const key = (hour: string) =>
      localQueryTimestampKey(`2026-10-0${day + 1}T${hour}:00:00.000Z`);
    await database.execute(
      "INSERT INTO visit_question_periods VALUES (?, 'measurements', ?, ?, 'd')",
      [`over-${id}`, key('00'), key('23')],
    );
  }
  await database.execute(
    "UPDATE saved_period_record_marks SET saved_key = '9' WHERE saved_key IS NOT NULL",
  );
}

test('a deletion of many sources marks the same results with one statement', () =>
  withFixture(async one =>
    withFixture(async all => {
      await saveQuestions(one);
      await saveQuestions(all);
      await one.database.transaction(async tx => {
        await writeAgentMemoryDeletionMarkers(tx, new Set(ids), kinds);
      });
      all.setRecording(true);
      await commitAgentMemoryWrites(
        ...([all.observed, new Map(), new Set(ids), kinds] as const),
      );
      const left = await marks(all);
      expect(left).toEqual(await marks(one));
      expect(
        left.filter(row => row.closed === 1).map(row => row.report_id),
      ).toEqual(['over-one', 'over-three', 'over-two']);
      for (const table of [
        first,
        'typed_deletion_markers',
        'typed_deletion_write_context',
      ]) {
        const rows = `SELECT * FROM ${table} ORDER BY source_id`;
        expect(await read(all, rows)).toEqual(await read(one, rows));
      }
      expect(
        await read(all, 'SELECT * FROM typed_deletion_write_context'),
      ).toEqual([]);
      // One for the result, whose ID a trigger can write again, and one for the rest.
      expect(
        all.statements.filter(({ sql }) =>
          sql.startsWith('DELETE FROM typed_deletion_write_context'),
        ),
      ).toHaveLength(2);
    }),
  ));

test('the first start after the update replaces the triggers and writes no saved data', () =>
  withFixture(async f => {
    await saveQuestions(f);
    const installed = await triggers(f);
    for (const { name, sql } of installed) {
      await f.database.execute(`DROP TRIGGER ${name}`);
      const earlier = String(sql)
        .replace(
          'AFTER DELETE ON typed_deletion_write_context',
          `AFTER INSERT ON ${first}`,
        )
        .replace(`OLD.marker_table = '${first}' AND `, '')
        .replaceAll('OLD.source_id', 'NEW.source_id');
      expect(earlier).not.toContain('OLD.');
      await f.database.execute(earlier);
    }
    const saved = await marks(f);
    const start = () => f.database.transaction(setupConversationArtifactSchema);
    await start();
    expect(
      (await triggers(f)).filter(row =>
        String(row.name).includes('visit_question'),
      ),
    ).toEqual(
      installed.filter(row => String(row.name).includes('visit_question')),
    );
    expect(await marks(f)).toEqual(saved);
    const cookie = await read(f, 'PRAGMA schema_version');
    await start();
    expect(await read(f, 'PRAGMA schema_version')).toEqual(cookie);
  }));
