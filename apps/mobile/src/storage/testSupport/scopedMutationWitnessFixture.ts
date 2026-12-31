import { observation as stockObservation } from '../../healthEvidence/testSupport/typedHeartRateObservation';
import { createRecordRepository } from '@orot/storage';
import type { SqlDatabase } from '@orot/storage';
import { initializeMemoryOnlyTempStore } from '../memoryOnlyTempStore';
import { settledRecordMutation } from '../protectedReadLease';
import {
  createScopedRecordMutationWitness,
  type ScopedMutationRule,
} from '../scopedRecordMutationWitness';
import { openFinalSaveSqlite } from './finalSaveSqlite';

const start = '2035-01-01T00:00:00Z';
const end = '2035-01-01T08:00:00Z';
export const observation = (id: string, at: string, amount = 72) =>
  stockObservation(id, 'heart_rate', amount, at, false);
export const inside = observation('synthetic-inside', '2035-01-01T04:00:00Z');
export const outside = observation('synthetic-outside', '2035-01-01T09:00:00Z');

export function rules(from = start, to = end): ScopedMutationRule[] {
  return [
    {
      table: 'health_observations',
      kind: 'relevant',
      parameters: [from, to],
      matches: (row, bind) =>
        `${row}.effective_at >= ${bind(0)} AND ${row}.effective_at < ${bind(1)}`,
    },
    { table: 'conversation_artifacts', kind: 'irrelevant' },
  ];
}

export async function fixture(owned = true) {
  const f = openFinalSaveSqlite(owned);
  await initializeMemoryOnlyTempStore(f.database);
  await f.database.execute(
    'CREATE TABLE health_observations(id TEXT PRIMARY KEY, effective_at TEXT, recorded_at TEXT, ingested_at TEXT NOT NULL, payload_json TEXT NOT NULL)',
  );
  await f.database.execute(
    'CREATE TABLE conversation_artifacts(id TEXT PRIMARY KEY, result_json TEXT NOT NULL)',
  );
  await f.database.execute('CREATE TABLE unknown_records(id TEXT PRIMARY KEY)');
  const repository = createRecordRepository(f.database);
  await repository.put('health_observation', inside);
  await repository.put('health_observation', outside);
  return { ...f, repository };
}
export type Witness = NonNullable<
  Awaited<ReturnType<typeof createScopedRecordMutationWitness>>
>;
export async function arm(
  database: SqlDatabase,
  scope = rules(),
  current = () => true,
) {
  let witness: Witness | undefined;
  await database.transaction(async tx => {
    witness = await createScopedRecordMutationWitness(
      database,
      tx,
      scope,
      current,
    );
    // The ordinary stock read belongs to the same initial transaction.
    expect(
      (await tx.execute('SELECT id FROM health_observations')).rows,
    ).toHaveLength(2);
  });
  const epoch = settledRecordMutation(database);
  if (!witness || epoch === undefined)
    throw new Error('Expected actual owned witness.');
  return { witness, epoch };
}
export const check = (
  armed: Awaited<ReturnType<typeof arm>>,
  database: SqlDatabase,
  signal = new AbortController().signal,
  transaction?: Parameters<Witness['current']>[0]['transaction'],
) =>
  armed.witness.current({
    signal,
    fromEpoch: armed.epoch,
    toEpoch: settledRecordMutation(database)!,
    transaction,
  });
export function untouched(mode: string) {
  return ['outside edit', 'outside delete', 'unrelated conversation'].includes(
    mode,
  );
}
