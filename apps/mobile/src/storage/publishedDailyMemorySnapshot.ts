import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import { createNativeProtectedDataWitness } from './nativeProtectedData';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { readRetentionSchemaCookie } from './canonicalRetentionSchema';
import {
  acquireIndependentReadEpoch,
  protectedDatabaseOwnerIdentity,
} from './protectedReadEpoch';

type Issuer = Readonly<{
  startupCurrent(): boolean;
  publishedCurrent(): boolean;
  committedCookie(): number | undefined;
}>;

type Enrollment = Readonly<{
  enabled: boolean;
  generation: number;
  deviceEpoch: string | null;
}>;
type Snapshot =
  | { kind: 'not-applicable' }
  | { kind: 'snapshot'; enrollment: Enrollment | null };

const issuers = new WeakMap<SqlDatabase, Issuer>();
const unavailable = () =>
  new Error('The published Daily Memory settings are unavailable.');

/** Register only the exact facade from the native startup path, without reopening it. */
export function registerPublishedDailyMemorySnapshot(
  database: SqlDatabase,
  issuer: Issuer,
) {
  if (issuers.has(database)) throw unavailable();
  issuers.set(database, issuer);
}

async function dataVersion(tx: SqlExecutor) {
  const { rows } = await tx.execute('PRAGMA data_version');
  const version = rows[0]?.data_version;
  if (
    rows.length !== 1 ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version)
  )
    throw unavailable();
  return version;
}

async function readEnrollment(tx: SqlExecutor): Promise<Enrollment | null> {
  const { rows } = await tx.execute(
    'SELECT enabled,generation,device_epoch FROM daily_report_automatic_memory WHERE singleton = 1',
  );
  if (!rows.length) return null;
  const row = rows[0];
  if (
    rows.length !== 1 ||
    (row.enabled !== 0 && row.enabled !== 1) ||
    typeof row.generation !== 'number' ||
    !Number.isSafeInteger(row.generation) ||
    row.generation < 0 ||
    (row.enabled === 1
      ? typeof row.device_epoch !== 'string' ||
        !/^[a-f0-9]{64}$/.test(row.device_epoch)
      : row.device_epoch !== null)
  )
    throw unavailable();
  return {
    enabled: row.enabled === 1,
    generation: row.generation,
    deviceEpoch: row.device_epoch as string | null,
  };
}

/** Presentation-only. Never repairs the schema or opens archive or writer authority. */
export async function readPublishedDailyMemorySnapshot(
  database: SqlDatabase,
  routeCurrent: () => boolean,
  confirmPresentationProtection: () => Promise<boolean>,
): Promise<Snapshot> {
  const issuer = issuers.get(database);
  if (!issuer || issuer.startupCurrent()) return { kind: 'not-applicable' };

  const owner = protectedDatabaseOwnerIdentity(database);
  const cookie = issuer.committedCookie();
  const current = () =>
    owner !== undefined &&
    issuers.get(database) === issuer &&
    protectedDatabaseOwnerIdentity(database) === owner &&
    issuer.publishedCurrent() &&
    routeCurrent() &&
    issuer.committedCookie() === cookie;
  if (!current() || cookie === undefined) throw unavailable();

  const confirm = bindLocalProtectedDataGeneration();
  const protection = createNativeProtectedDataWitness();
  if (!confirm || !protection?.isForeground()) throw unavailable();
  let blocked = false;
  const stop = protection.subscribeToLoss(() => {
    blocked = true;
  });
  const admitted = () => !blocked && protection.isForeground() && current();
  try {
    if (!admitted() || !(await confirm()) || !admitted()) throw unavailable();
    const epoch = acquireIndependentReadEpoch(database);
    if (!epoch) throw unavailable();
    const live = () => epoch.current() && admitted();
    let captured:
      { version: number; enrollment: Enrollment | null } | undefined;
    try {
      await database.transaction(async tx => {
        if (!live()) throw unavailable();
        const version = await dataVersion(tx);
        if ((await readRetentionSchemaCookie(tx)) !== cookie || !live())
          throw unavailable();
        captured = { version, enrollment: await readEnrollment(tx) };
        if (!live()) throw unavailable();
      });

      if (
        !captured ||
        !live() ||
        !(await confirmPresentationProtection()) ||
        !(await confirm()) ||
        !live()
      )
        throw unavailable();
      // Read after transaction settlement, against the identical local connection.
      // SQLite reports an intervening foreign commit even when its snapshot could
      // not see that commit and the local writer epoch did not change.
      if (
        (await readRetentionSchemaCookie(database)) !== cookie ||
        (await dataVersion(database)) !== captured.version ||
        !live()
      )
        throw unavailable();
      return { kind: 'snapshot', enrollment: captured.enrollment };
    } finally {
      epoch.dispose();
    }
  } finally {
    stop();
  }
}
