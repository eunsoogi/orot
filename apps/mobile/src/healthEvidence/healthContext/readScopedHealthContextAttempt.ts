import type { SqlDatabase } from '@orot/storage';
import {
  protectedDatabaseOwnerIdentity,
  settledRecordMutation,
} from '../../storage/protectedReadEpoch';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { readCommittedReports } from './reportTransaction';
import { registerStockScopedHealthProofs } from './readScopedHealthWriterProof';
import { ScopedHealthMembers } from './scopedHealthMembers';
import { readIssuedScopedHealthContext } from './readIssuedScopedHealthContext';
import { HealthContextChangedError } from './healthContextChangedError';
import type { ScopedHealthRun } from './scopedHealthRun';
import type { HealthContextReader } from './reader';
import type {
  HealthContextReport,
  HealthContextTopic,
  HealthContextWindow,
} from './types';
import type { HealthContextTrace } from './trace';
import {
  readHealthContextTopics,
  type HealthContextTopicReader,
} from './topicReader';
import { type HealthContextCalendarScope } from './calendarReadScope';
import { scopedHealthReadBatch } from './scopedHealthReadBatch';

export type StockOwner = Readonly<{
  read: HealthContextReader;
  database: SqlDatabase;
  prepare: (trace?: HealthContextTrace) => Promise<void>;
  calendar?: HealthContextCalendarScope;
  run?: ScopedHealthRun;
  current(): boolean;
}>;

/** A report run reads once under its own newly armed witness, and every
 * resulting topic owns that same original event witness. Later reproof borrows
 * that witness and never arms another one. */
export async function readStockAttempt(
  input: StockOwner,
  window: HealthContextWindow,
  topics: readonly HealthContextTopic[],
  callerSignal?: AbortSignal,
  trace?: HealthContextTrace,
  moving?: Parameters<HealthContextTopicReader>[4],
): Promise<readonly HealthContextReport[]> {
  const { database, read, prepare, calendar, run, current } = input;
  const signal = callerSignal ?? run?.signal ?? new AbortController().signal;
  const fallback = () =>
    readHealthContextTopics(read, window, topics, signal, trace, moving);
  if (signal.aborted) throw new Error('Health context was cancelled.');
  if (moving) return fallback();
  const protection = run?.nativeProtection();
  const native = run ? null : createNativeProtectedDataWitness();
  const available = async () =>
    protection
      ? protection.isForeground() && (await protection.available())
      : !!native && native.isForeground() && (await native.confirmAvailable());
  if (!current() || !(await available())) return fallback();
  const privateController = new AbortController();
  const cancelPrivate = () => privateController.abort();
  signal.addEventListener('abort', cancelPrivate, { once: true });
  run?.signal.addEventListener('abort', cancelPrivate, { once: true });
  let release: (() => void) | undefined;
  let lost = false;
  try {
    const onLoss = () => {
      lost = true;
      cancelPrivate();
    };
    try {
      if (protection) {
        protection.signal.addEventListener('abort', onLoss, { once: true });
        release = () => protection.signal.removeEventListener('abort', onLoss);
        if (protection.signal.aborted) onLoss();
      } else if (native) release = native.subscribeToLoss(onLoss);
      else return fallback();
    } catch {
      return fallback();
    }
    await prepare(trace);
    const owner = protectedDatabaseOwnerIdentity(database);
    if (!owner || signal.aborted || !current()) return fallback();
    const live = () =>
      current() &&
      !lost &&
      !signal.aborted &&
      !privateController.signal.aborted;
    window = {
      ...window,
      ...(window.doseHistory ? { doseHistory: { ...window.doseHistory } } : {}),
    };
    const requested = [...new Set(topics)];
    if (run) {
      let admitted = false;
      const issued = await readIssuedScopedHealthContext({
        database,
        owner,
        window,
        requested,
        signal,
        readSignal: privateController.signal,
        trace,
        calendar,
        live,
        witnessCurrent: () => current() && (admitted || live()),
      });
      if (!issued) {
        if (!live())
          throw new HealthContextChangedError(
            'Scoped health context was retired.',
          );
        return fallback();
      }
      const { reports, witness } = issued;
      if (
        !live() ||
        !(await available()) ||
        !live() ||
        protectedDatabaseOwnerIdentity(database) !== owner
      ) {
        await witness.dispose().catch(() => undefined);
        throw new HealthContextChangedError(
          'Scoped health context was retired.',
        );
      }
      admitted = true;
      if (!run.own(() => witness.dispose()))
        throw new HealthContextChangedError(
          'Scoped health context was retired.',
        );
      registerStockScopedHealthProofs({
        reports,
        requested,
        run,
        database,
        owner,
        window,
        witness,
        calendar,
        current,
        available,
      });
      return reports;
    }
    const epoch = settledRecordMutation(database);
    if (epoch === undefined) return fallback();
    const { take, publish } = scopedHealthReadBatch({
      window,
      requested,
      signal,
      trace,
      calendar,
      owner,
      epoch,
      live,
    });
    const members = new ScopedHealthMembers(privateController.signal);
    const raw = await readCommittedReports(
      database,
      tx => take(tx, members),
      signal,
      trace,
    );
    if (
      !live() ||
      !(await available()) ||
      protectedDatabaseOwnerIdentity(database) !== owner ||
      settledRecordMutation(database) !== epoch
    )
      return raw;
    return publish(raw, members);
  } finally {
    signal.removeEventListener('abort', cancelPrivate);
    run?.signal.removeEventListener('abort', cancelPrivate);
    release?.();
  }
}
