import { retireScopedHealthReportReceipt } from './scopedHealthReportReceipt';
import {
  scopedHealthContextReader,
  registerScopedHealthContextReaderAlias,
  disposeScopedHealthContextReader,
} from './scopedHealthContextReader';
import {
  createHealthContextCalendarScope,
  type HealthContextCalendarScope,
} from './calendarReadScope';
import {
  startReportCalculationDiagnostic,
  endReportCalculationDiagnostic,
} from './reportCalculationDiagnostic';
import type { SqlDatabase } from '@orot/storage';
import {
  committedReportCache,
  committedReportCalendar,
  type CommittedReportScope,
} from './committedReportScope';
import type { HealthContextReader } from './reader';
import {
  readHealthContextTopics,
  registerHealthContextTopicReader,
} from './topicReader';
import type { HealthContextReport } from './types';

type Operation = { readonly read: HealthContextReader; dispose(): void };
const owners = new WeakMap<
  HealthContextReader,
  (signal?: AbortSignal, shared?: CommittedReportScope) => Operation
>();

/** Only the production database reader installs this capability. Generic readers
 * and aliases must retain their original validation and native ownership. */
export function registerHealthContextReadOwner(
  reader: HealthContextReader,
  database: SqlDatabase,
  readWithCache: (
    cache: Map<string, HealthContextReport>,
    calendar: HealthContextCalendarScope,
  ) => HealthContextReader,
) {
  owners.set(reader, (operationSignal, shared) => {
    const sharedCache = committedReportCache(shared, database);
    const cache = sharedCache ?? new Map<string, HealthContextReport>();
    if (!sharedCache) startReportCalculationDiagnostic(cache);
    const sharedCalendar = committedReportCalendar(shared, database);
    const calendar = sharedCalendar ?? createHealthContextCalendarScope();
    const scoped = readWithCache(cache, calendar);
    const clearDiagnostic = () => {
      disposeScopedHealthContextReader(scoped);
      if (!sharedCache) endReportCalculationDiagnostic(cache);
      if (!sharedCalendar) calendar.dispose();
    };
    if (operationSignal?.aborted) clearDiagnostic();
    operationSignal?.addEventListener('abort', clearDiagnostic, { once: true });
    let disposed = false;
    // Both forms keep the same caller and operation cancellation and fall back
    // to the base reader after disposal.
    const guarded = async <T>(
      callerSignal: AbortSignal | undefined,
      released: () => Promise<T>,
      run: (signal: AbortSignal) => Promise<T>,
    ): Promise<T> => {
      if (disposed) return released();
      const controller = new AbortController();
      const cancel = () => controller.abort();
      const signals = [callerSignal, operationSignal].filter(
        (value): value is AbortSignal => value !== undefined,
      );
      for (const signal of signals) {
        if (signal.aborted) cancel();
        signal.addEventListener('abort', cancel, { once: true });
      }
      try {
        return await run(controller.signal);
      } finally {
        for (const signal of signals)
          signal.removeEventListener('abort', cancel);
        // Disposal can overlap a queued transaction. Never retain its late result.
        if (disposed && !sharedCache) cache.clear();
      }
    };
    const read: HealthContextReader = (...args) =>
      guarded(
        args[2],
        () => reader(...args),
        signal => scoped(args[0], args[1], signal, args[3]),
      );
    registerHealthContextTopicReader(
      read,
      (window, topics, signal, trace, moving) =>
        guarded(
          signal,
          () =>
            readHealthContextTopics(
              reader,
              window,
              topics,
              signal,
              trace,
              moving,
            ),
          scopedSignal =>
            readHealthContextTopics(
              scoped,
              window,
              topics,
              scopedSignal,
              trace,
              moving,
            ),
        ),
    );
    registerScopedHealthContextReaderAlias(read, run => {
      const scopedMembers = scopedHealthContextReader(scoped, run);
      if (!scopedMembers || disposed) return;
      const scopedRead: HealthContextReader = async (...args) => {
        const report = await guarded(
          args[2],
          () => reader(...args),
          signal => scopedMembers(args[0], args[1], signal, args[3]),
        );
        if (disposed) retireScopedHealthReportReceipt(report);
        return report;
      };
      registerHealthContextTopicReader(
        scopedRead,
        async (window, topics, signal, trace, moving) => {
          const reports = await guarded(
            signal,
            () =>
              readHealthContextTopics(
                reader,
                window,
                topics,
                signal,
                trace,
                moving,
              ),
            current =>
              readHealthContextTopics(
                scopedMembers,
                window,
                topics,
                current,
                trace,
                moving,
              ),
          );
          if (disposed) reports.forEach(retireScopedHealthReportReceipt);
          return reports;
        },
      );
      return scopedRead;
    });
    return {
      read,
      dispose() {
        disposed = true;
        clearDiagnostic();
        operationSignal?.removeEventListener('abort', clearDiagnostic);
        if (!sharedCache) cache.clear();
      },
    };
  });
}

/** Scope only aggregate reuse, not source validity. Every read retains the
 * database generation/cancellation fence; escaped aliases fall back after release. */
export function beginHealthContextReadOperation(
  reader: HealthContextReader,
  signal?: AbortSignal,
  shared?: CommittedReportScope,
): Operation | undefined {
  return owners.get(reader)?.(signal, shared);
}

/** Capture-only issuance pins the factory registration, not a mutable reader lookup.
 * Re-registration revokes both unopened and already-open calculation leases. */
export function capturedHealthContextReadOwner(reader: HealthContextReader) {
  const owner = owners.get(reader);
  if (!owner) return undefined;
  return {
    key: owner as object,
    current: () => owners.get(reader) === owner,
    open(signal: AbortSignal): Operation | undefined {
      if (signal.aborted || owners.get(reader) !== owner) return undefined;
      const operation = owner(signal);
      let active = true;
      const current = () => active && owners.get(reader) === owner;
      const captured: HealthContextReader = (...args) =>
        current() ? operation.read(...args) : reader(...args);
      registerScopedHealthContextReaderAlias(captured, run => {
        const scopedMembers = scopedHealthContextReader(operation.read, run);
        if (!scopedMembers || !current()) return;
        const scopedRead: HealthContextReader = async (...args) => {
          const report = await (current()
            ? scopedMembers(...args)
            : reader(...args));
          if (!current()) retireScopedHealthReportReceipt(report);
          return report;
        };
        registerHealthContextTopicReader(
          scopedRead,
          async (window, topics, topicSignal, trace, moving) => {
            const reports = await readHealthContextTopics(
              current() ? scopedMembers : reader,
              window,
              topics,
              topicSignal,
              trace,
              moving,
            );
            if (!current()) reports.forEach(retireScopedHealthReportReceipt);
            return reports;
          },
        );
        return scopedRead;
      });
      return {
        read: captured,
        dispose() {
          active = false;
          operation.dispose();
        },
      };
    },
  };
}
