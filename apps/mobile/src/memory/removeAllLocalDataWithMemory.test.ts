import '../../test-support/mocks/conversationExecution';
import '../../test-support/mocks/localAndMemoryStorage';
import {
  CALENDAR_IMPORT_OFF_CHECKPOINT,
  keptLocalCheckpoints,
  keptLocalTables,
  restartedLocalTables,
} from '@orot/storage';
import {
  isCalendarImportOff,
  noteCalendarImport,
} from '../calendar/calendarImportSwitch';
import {
  areHealthImportsOff,
  resumeHealthImports,
} from '../healthkit/healthImportRetirement';
import {
  clearedFiles,
  everyRow,
  filesWithSeededText,
  withSeededLocalData,
} from '../localDataClear/testSupport/localDataClearFixture';
import { subscribeLocalDataClear } from '../storage/localDataClearEvents';
import { mainTables, seededText } from '../storage/testSupport/seedEveryTable';
import { removeAllLocalDataWithMemory } from './removeAllLocalDataWithMemory';

const checkpoints = 'healthkit_sync_checkpoints';
const contentCheckpoint = 'healthkit:synthetic-import';

beforeEach(() => {
  noteCalendarImport(false);
  resumeHealthImports();
});

test('empties every table but the settings', () =>
  withSeededLocalData(async ({ database }) => {
    for (const key of [...keptLocalCheckpoints.slice(0, 4), contentCheckpoint])
      await database.execute(
        `INSERT OR REPLACE INTO ${checkpoints} (checkpoint_key, value, updated_at) VALUES (?, ?, ?)`,
        [key, 'synthetic-value', 'synthetic-time'],
      );
    await database.execute('CREATE TABLE added_later (body TEXT)');
    await database.execute('INSERT INTO added_later (body) VALUES (?)', [
      seededText,
    ]);
    const schema = () =>
      database
        .execute('SELECT type, name, tbl_name, sql FROM main.sqlite_master')
        .then(({ rows }) => rows.map(row => JSON.stringify(row)).sort());
    const before = { rows: await everyRow(database), schema: await schema() };
    expect(
      Object.entries(before.rows)
        .filter(([name, rows]) => !rows.length && !name.startsWith('sqlite_'))
        .map(([name]) => name),
    ).toEqual([]);
    const files = clearedFiles();
    const notified = jest.fn();
    const stop = subscribeLocalDataClear(notified);

    await expect(
      removeAllLocalDataWithMemory({ removeFiles: files.remove }),
    ).resolves.toEqual({ files: 'removed' });
    stop();

    expect(notified).toHaveBeenCalledTimes(1);
    expect(files.present).toEqual(new Set());
    const after = await everyRow(database);
    for (const { name } of await mainTables(database)) {
      if (keptLocalTables.has(name))
        expect([name, after[name]]).toEqual([name, before.rows[name]]);
      else if (name in restartedLocalTables)
        expect([name, after[name]!.length]).toEqual([
          name,
          before.rows[name]!.length,
        ]);
      else if (name !== checkpoints)
        expect([name, after[name]]).toEqual([name, []]);
    }
    expect(
      (after[checkpoints] as { checkpoint_key: string }[])
        .map(row => row.checkpoint_key)
        .sort(),
    ).toEqual(
      [
        ...keptLocalCheckpoints.slice(0, 4),
        CALENDAR_IMPORT_OFF_CHECKPOINT,
      ].sort(),
    );
    expect(await schema()).toEqual(before.schema);
    expect(
      (await database.execute('PRAGMA foreign_key_check')).rows.filter(
        row => !keptLocalTables.has(String(row.table)),
      ),
    ).toEqual([]);
    expect(isCalendarImportOff()).toBe(true);
    expect(areHealthImportsOff()).toBe(true);
  }));

test('leaves no deleted text in the database file or its log', () =>
  withSeededLocalData(async ({ database, filename }) => {
    // Settings stay in the file, so this copy starts without their rows.
    const { rows: triggers } = await database.execute(
      "SELECT name, sql FROM main.sqlite_master WHERE type = 'trigger'",
    );
    for (const { name } of triggers)
      await database.execute(`DROP TRIGGER "${name}"`);
    for (const { name } of await mainTables(database))
      if (keptLocalTables.has(name))
        await database.execute(`DELETE FROM "${name}"`);
    for (const { sql } of triggers) await database.execute(String(sql));
    expect(filesWithSeededText(filename)).not.toEqual([]);

    await removeAllLocalDataWithMemory({ removeFiles: clearedFiles().remove });

    expect(filesWithSeededText(filename)).toEqual([]);
  }));

test('says exactly which tables and progress rows a clear keeps', () => {
  // Adding a name here means that it holds a setting or a consent, not content.
  expect([...keptLocalTables].sort()).toEqual([
    'assistant_appearance',
    'authored_note_memory_enrollment',
    'authored_routine_memory_enrollment',
    'conversation_memory_switch',
    'daily_report_automatic_memory',
    'inference_consent_receipts',
    'meal_menu_auto_analysis',
    'meal_record_sharing',
    'ordinary_conversation_memory_enrollment',
    'settings_inference_grants',
    'settings_joint_activation_receipts',
    'settings_voice_pair_selection',
    'unified_consent_choices',
    'visit_questions_link_memory_enrollment',
  ]);
  expect(keptLocalCheckpoints).toEqual([
    'home:metric-selection:v1',
    'home:widget-selection:v1',
    'onboarding:record-sync',
    'onboarding:calendar-sync',
    'calendar:import-off',
    'local-data-clear:unfinished',
  ]);
});
