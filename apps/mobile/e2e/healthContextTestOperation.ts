import {
  databaseLibraryPath,
  isSQLCipher,
  open,
} from '../src/storage/officialDatabaseClient';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { createHealthContextReader } from '../src/healthEvidence/healthContext/reader';
import { HEALTH_CONTEXT_TOPICS } from '../src/healthEvidence/healthContext/types';
import { projectHealthContext } from '../src/healthEvidence/healthContext/projection';
import { recentHealthContextWindow } from '../src/healthEvidence/healthContext/window';
import {
  contextWindow,
  seedHealthContextNativeRecords,
} from './healthContextNativeFixtures';

/** The native test owns one random-key encrypted DB, never the user's health store, Keychain or network. */
export async function runHealthContextTestOperation(identifier: unknown) {
  if (
    typeof identifier !== 'string' ||
    !/^test-health-context-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(
      identifier,
    )
  )
    throw new Error('Health context verification requires an isolated UUID');
  if (!isSQLCipher())
    throw new Error('Health context verification requires SQLCipher');
  const random = new Uint8Array(32);
  globalThis.crypto.getRandomValues(random);
  const database = open({
    name: identifier + '.db',
    location: databaseLibraryPath(),
    encryptionKey: Array.from(random, byte =>
      byte.toString(16).padStart(2, '0'),
    ).join(''),
  });
  try {
    const cipher = await database.execute('PRAGMA cipher_version');
    if (!cipher.rows[0]?.cipher_version)
      throw new Error('SQLCipher is unavailable');
    await runMigrations(database);
    const records = createRecordRepository(database);
    await seedHealthContextNativeRecords(records);
    const read = createHealthContextReader(database);
    let quantityReads = 0;
    const trace: import('../src/healthEvidence/healthContext/trace').HealthContextTrace =
      (phase, status) => {
        if (phase === 'quantities' && status === 'started') quantityReads++;
      };
    const started = Date.now();
    const report = await read(
      contextWindow,
      HEALTH_CONTEXT_TOPICS,
      undefined,
      trace,
    );
    const elapsedMs = Date.now() - started;
    const expected = JSON.stringify(report);
    const cached = await read(
      contextWindow,
      HEALTH_CONTEXT_TOPICS,
      undefined,
      trace,
    );
    const cachedEqual = JSON.stringify(cached) === expected;
    // Cache reuse is work/value equivalence, not caller-object identity. A caller
    // may receive a mutable first result or a frozen snapshot; neither may poison reuse.
    const target = report.quantities[0]?.days[0];
    const originalMean = target?.mean;
    let mutationIsolated = false;
    try {
      if (target) Reflect.set(target, 'mean', -999999);
      const afterMutation = await read(
        contextWindow,
        HEALTH_CONTEXT_TOPICS,
        undefined,
        trace,
      );
      mutationIsolated =
        Boolean(target) && JSON.stringify(afterMutation) === expected;
    } finally {
      if (target) Reflect.set(target, 'mean', originalMean);
    }
    const cacheReused = quantityReads === 1 && cachedEqual && mutationIsolated;
    // Exercise a longer 90-day calendar on Hermes/SQLCipher alongside the four-day exact oracle.
    const longStarted = Date.now();
    const longReport = await read(
      recentHealthContextWindow(
        90,
        contextWindow.toExclusive,
        contextWindow.timeZone,
      ),
      HEALTH_CONTEXT_TOPICS,
    );
    const longElapsedMs = Date.now() - longStarted;
    const pressure = report.quantities.find(
      series => series.concept === 'blood pressure systolic',
    );
    const stepSums = report.quantities
      .filter(series => series.concept === 'step_count')
      .map(series => series.days.reduce((sum, day) => sum + day.sum, 0))
      .sort((a, b) => a - b);
    await records.delete('health_observation', 'bp-1-0');
    const beforeDeletionRead = quantityReads;
    const deleted = await read(
      contextWindow,
      HEALTH_CONTEXT_TOPICS,
      undefined,
      trace,
    );
    const changedPressure = deleted.quantities.find(
      series => series.concept === 'blood pressure systolic',
    );
    for (const [id, at, amount] of [
      ['before', '2026-10-01T00:00:00.0001Z', 1],
      ['start', '2026-10-01T00:00:00.0005Z', 2],
      ['last', '2026-10-02T00:00:00.0001Z', 4],
      ['end', '2026-10-02T00:00:00.0005Z', 8],
    ] as const) {
      await records.put('health_observation', {
        id: `precision-${id}`,
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: '2026-10-20T00:00:00Z',
        provenance: { origin: 'user_reported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
        observationKind: 'measurement',
        concept: 'heart_rate',
        value: { kind: 'quantity', amount, unit: 'count/min' },
      });
    }
    const precision = await read(
      {
        fromInclusive: '2026-10-01T00:00:00.0005Z',
        toExclusive: '2026-10-02T00:00:00.0005Z',
        timeZone: 'UTC',
      },
      ['measurements'],
    );
    const projected = projectHealthContext(report);
    return {
      encrypted: true,
      synthetic: true,
      calendarDays: report.days.length,
      firstDate: report.days[0]?.date,
      pressureDays: pressure?.days.length,
      pressureSamples: pressure?.days.reduce(
        (sum, day) => sum + day.samples,
        0,
      ),
      pressureDailyMeans: pressure?.days.map(day => day.mean),
      bodyMass: report.quantities.find(series => series.concept === 'body_mass')
        ?.days[0]?.latest,
      stepSums,
      medication: report.medications[0],
      sleep: report.sleep[0],
      symptoms: report.symptoms,
      cacheReused,
      deletionInvalidated:
        quantityReads === beforeDeletionRead + 1 &&
        deleted.deletionGeneration > report.deletionGeneration &&
        changedPressure?.days[0]?.samples === 1 &&
        changedPressure.days[0].mean === 141,
      tempStore: (await database.execute('PRAGMA temp_store')).rows[0]
        ?.temp_store,
      projectedBytes: new TextEncoder().encode(JSON.stringify(projected))
        .byteLength,
      longWindowDays: longReport.days.length,
      longProjectedBytes: new TextEncoder().encode(
        JSON.stringify(projectHealthContext(longReport)),
      ).byteLength,
      longElapsedMs,
      exactBoundarySums: precision.quantities
        .find(series => series.concept === 'heart_rate')
        ?.days.map(day => day.sum),
      exactPartialDays:
        precision.days.length === 2 && precision.days.every(day => day.partial),
      elapsedMs,
    };
  } finally {
    await database.deleteSynthetic!();
  }
}
