import type { SqlDatabase } from '@orot/storage';
import {
  protectedDatabaseOwnerIdentity,
  settledRecordMutation,
} from '../../storage/protectedReadEpoch';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { hasMemoryOnlyTempStore } from '../../storage/memoryOnlyTempStore';
import { ownedScopedRecordEpoch } from '../../storage/scopedMutationControl';
import {
  readCommittedReports,
  calculateGenerationCheckedReports,
} from './reportTransaction';
import { scopedHealthReportReceipt } from './scopedHealthReportReceipt';
import { registerStockScopedHealthProofs } from './readScopedHealthWriterProof';
import { ScopedHealthMembers } from './scopedHealthMembers';
import { scopedHealthMutationRules } from './scopedHealthMutationRules';
import {
  admitScopedEvidenceWitness,
  type OwnedScopedEvidenceWitness,
} from './scopedEvidenceWitnessAdmission';
import { sameScopedEvidence } from './scopedEvidenceProof';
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

/** The local prepass supplies exact stock descriptors, but is never exposed
 * as relaxed authority. Shared admission arms in a native-owned transaction
 * before the authoritative repeat, and every resulting topic owns that same
 * original event witness. */
export async function readStockAttempt(
  input: StockOwner,
  window: HealthContextWindow,
  topics: readonly HealthContextTopic[],
  callerSignal?: AbortSignal,
  trace?: HealthContextTrace,
  moving?: Parameters<HealthContextTopicReader>[4],
  reuse?: OwnedScopedEvidenceWitness,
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
    const epoch = settledRecordMutation(database);
    if (!owner || epoch === undefined || signal.aborted || !current())
      return fallback();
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
    const { days, take, publish } = scopedHealthReadBatch({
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
    let rules: Awaited<ReturnType<typeof scopedHealthMutationRules>>;
    const raw = await readCommittedReports(
      database,
      async tx => {
        if (
          run &&
          !reuse &&
          ownedScopedRecordEpoch(tx, owner) === epoch &&
          (await hasMemoryOnlyTempStore(tx).catch(() => false))
        )
          rules = await scopedHealthMutationRules(
            tx,
            requested,
            window,
            days,
          ).catch(() => undefined);
        return take(tx, members);
      },
      signal,
      trace,
    );
    if (
      !live() ||
      !(await available()) ||
      protectedDatabaseOwnerIdentity(database) !== owner ||
      settledRecordMutation(database) !== epoch
    ) {
      if (run)
        throw new HealthContextChangedError(
          'Scoped health context was retired.',
        );
      return raw;
    }
    const initial = publish(raw, members, reuse);
    if (reuse || !run || !rules) return initial;
    const prior = initial.map(scopedHealthReportReceipt);
    if (prior.some(value => value === undefined)) return initial;
    let admittedRun = false;
    const admissionCurrent = () => current() && (admittedRun || live());
    const admitted = await admitScopedEvidenceWitness<
      readonly HealthContextReport[]
    >({
      database,
      owner,
      epoch,
      priorReceipt: prior[0]!,
      rules,
      signal: run.signal,
      isCurrent: admissionCurrent,
      protectedDataAvailable: available,
      async readInTransaction(tx, witness) {
        const repeatedMembers = new ScopedHealthMembers(
          privateController.signal,
        );
        const repeat = await calculateGenerationCheckedReports(
          tx,
          owned => take(owned, repeatedMembers),
          signal,
        );
        if (ownedScopedRecordEpoch(tx, owner) !== epoch) return;
        const reports = publish(repeat, repeatedMembers, witness);
        const receipts = reports.map(scopedHealthReportReceipt);
        if (
          !receipts.every(
            (value, index) =>
              !!value && sameScopedEvidence(prior[index]!, value),
          )
        )
          return;
        return { receipt: receipts[0]!, epoch, value: reports };
      },
    });
    if (admitted.status === 'strict') return initial;
    if (admitted.status !== 'ready')
      throw new HealthContextChangedError(
        'Scoped health context could not remain current.',
      );
    const witness = admitted.witness;
    if (!live()) {
      await witness.dispose().catch(() => undefined);
      throw new HealthContextChangedError('Scoped health context was retired.');
    }
    admittedRun = true;
    if (!run.own(() => witness.dispose()))
      throw new HealthContextChangedError('Scoped health context was retired.');
    const reports = admitted.repeat.value;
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
      async reread(topic, checkSignal) {
        const [fresh] = await readStockAttempt(
          input,
          window,
          [topic],
          checkSignal,
          undefined,
          undefined,
          witness,
        );
        return fresh;
      },
    });
    return reports;
  } finally {
    signal.removeEventListener('abort', cancelPrivate);
    run?.signal.removeEventListener('abort', cancelPrivate);
    release?.();
  }
}
