import '../../../test-support/mocks/deviceKeychain';
import {
  createManualHistoryRepository,
  localQueryTimestampKey,
  type SqlDatabase,
} from '@orot/storage';
import {
  audioSourceRecord,
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import {
  installEarlierToolPeriodInserts,
  installedToolPeriodInserts,
  toolPeriodInserts,
} from '../testSupport/earlierToolPeriodInserts';
import { launchDatabase } from '../testSupport/launchedDatabaseFixture';
import {
  makeMeasurementObservation,
  measurementAt,
  measurementPeriodWindow,
} from '../testSupport/measurementPeriodFixture';

type Launched = Awaited<ReturnType<typeof launchDatabase>>;

async function withFile(run: (path: string) => Promise<void>) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-tool-period-'));
  try {
    await run(join(directory, 'synthetic.db'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
const withApp = (run: (app: Launched) => Promise<void>) =>
  withFile(async path => {
    const app = await launchDatabase(path);
    try {
      await run(app);
    } finally {
      app.close();
    }
  });

/** One saved call that read a period of measurements, and one that read a
 * record by its ID. */
async function saveCalls(db: SqlDatabase, kind: string, id: string) {
  for (const call of ['period', 'record'])
    await db.execute(
      'INSERT INTO conversation_tool_events (session_id, message_id, created_at, run_id, call_id, event_json) VALUES (?, ?, ?, ?, ?, ?)',
      ['session', 'message', measurementAt, 'run', call, '{}'],
    );
  const { fromInclusive, toExclusive } = measurementPeriodWindow;
  await db.execute(
    'INSERT INTO conversation_tool_periods (artifact_id, session_id, run_id, call_id, topic, from_key, to_key) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      ...['a', 'session', 'run', 'period', 'measurements'],
      localQueryTimestampKey(fromInclusive),
      localQueryTimestampKey(toExclusive),
    ],
  );
  await db.execute(
    'INSERT INTO conversation_tool_dependencies (artifact_id, session_id, run_id, call_id, record_kind, record_id) VALUES (?, ?, ?, ?, ?, ?)',
    ['b', 'session', 'run', 'record', kind, id],
  );
}
const savedCalls = async (db: SqlDatabase) =>
  (
    await db.execute(
      'SELECT call_id FROM conversation_tool_events ORDER BY call_id',
    )
  ).rows.map(row => row.call_id);
const weight = (id: string) =>
  makeMeasurementObservation(id, 'body_mass', 65, 'kg');

test('a corrected transcript still erases the calls that read what came from it', () =>
  withApp(async ({ db, repository }) => {
    const audio = audioSourceRecord('recording');
    await repository.sourceRecords.create(audio);
    await repository.transcripts.append([
      {
        ...{ id: 'segment:r1', transcriptId: 'segment', revision: 1 },
        recordingSourceId: audio.id,
        segmentOrdinal: 0,
        text: 'Synthetic weight',
        language: 'ko-KR',
        recordingDurationMs: 5000,
        audioRange: { startMs: 0, endMs: 1800 },
        effectiveAt: measurementAt,
        recordedAt: measurementAt,
        ingestedAt: measurementAt,
        provenance: {
          origin: 'derived',
          sourceRecordIds: [audio.id],
          source: {
            system: 'Synthetic speech',
            sourceIdentifier: 'dictation_transcriber',
            sourceVersion: 'synthetic',
          },
        },
        reviewState: { status: 'unreviewed' },
      },
    ]);
    await repository.put('health_observation', {
      ...weight('spoken'),
      provenance: { origin: 'derived', sourceRecordIds: ['segment:r1'] },
    });
    await saveCalls(db, 'health_observation', 'spoken');
    await repository.put('health_observation', weight('added'));
    expect(await savedCalls(db)).toEqual(['period', 'record']);

    // The correction is a new revision, and the health record keeps its row.
    await repository.transcripts.correct(
      'segment:r1',
      'Corrected synthetic weight',
      '2026-10-05T10:02:00.000Z',
    );
    expect(await savedCalls(db)).toEqual([]);
  }));

test('a corrected note still erases the call that read the earlier one', () =>
  withApp(async ({ db }) => {
    let notes = 0;
    const history = createManualHistoryRepository(db, {
      createId: () => `note-${++notes}`,
      clock: () => measurementAt,
    });
    const draft = {
      kind: 'note',
      title: 'Synthetic note',
      details: 'Synthetic body',
      effectiveDate: { status: 'unknown' },
    } as const;
    await history.create(draft);
    await saveCalls(db, 'manual_history', 'note-1');
    await history.create(draft);
    expect(await savedCalls(db)).toEqual(['period', 'record']);

    await history.correct('note-1', { ...draft, details: 'Corrected body' });
    expect(await savedCalls(db)).toEqual(['period']);
  }));

test('an app update leaves no trigger that erases a call when a record is added', () =>
  withFile(async path => {
    const schema = async ({ db }: Launched) =>
      (
        await db.execute(
          'SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name',
        )
      ).rows;
    const version = async ({ db }: Launched) =>
      (await db.execute('PRAGMA schema_version')).rows[0]?.schema_version;
    const fresh = await launchDatabase(path);
    const current = await schema(fresh);
    await installEarlierToolPeriodInserts(fresh.db);
    expect(await installedToolPeriodInserts(fresh.db)).toEqual(
      [...toolPeriodInserts].sort(),
    );
    fresh.close();

    const updated = await launchDatabase(path);
    expect(await installedToolPeriodInserts(updated.db)).toEqual([]);
    expect(await schema(updated)).toEqual(current);
    const settled = await version(updated);
    updated.close();

    // The next start has nothing left to change.
    const next = await launchDatabase(path);
    expect(await version(next)).toBe(settled);
    next.close();
  }));
