import { NativeModules } from 'react-native';
import {
  bindRecentDiagnosticPage,
  startRecentReadAttempt,
  traceRecentFirstRow,
  traceRecentReadAttempt,
} from '../../providers/recentReadAttempt';
import { reportRecentSourceFailure } from '../../providers/recentSourceFailureDiagnostic';
import { BoundReadRevisionChanged } from '../../storage/boundReadResultWitness';
import { observeRecentReadStage } from '../recentSavedMaterialReadDiagnostics';

test('opt-in separates overlapping stale, successful, and refused attempts', async () => {
  const original = NativeModules.OrotProviderDiagnostics;
  const report = jest.fn();
  try {
    NativeModules.OrotProviderDiagnostics = {
      enabled: true,
      reportRecentAttempt: report,
    };
    const [stale, fresh, denied] = Array.from(
      { length: 3 },
      () => new AbortController().signal,
    );
    for (const signal of [stale, fresh, denied])
      startRecentReadAttempt(signal!);
    let fail!: () => void;
    const gate = new Promise<void>(resolve => {
      fail = resolve;
    });
    const prior = observeRecentReadStage(
      'recent_records_source_read',
      () => true,
      async () => {
        await gate;
        const error = new BoundReadRevisionChanged();
        reportRecentSourceFailure('recent_records_agent_catalog', error, stale);
        throw error;
      },
      stale,
    );
    const rejection = prior.catch((error: unknown) => error);
    await observeRecentReadStage(
      'recent_records_source_read',
      () => true,
      async () => true,
      fresh,
    );
    traceRecentReadAttempt(denied, 'admission', 'unavailable');
    fail();
    expect(await rejection).toBeInstanceOf(BoundReadRevisionChanged);
    await observeRecentReadStage(
      'recent_records_reproof',
      () => true,
      async () => true,
      fresh,
    );
    const rows = [{ key: 'synthetic record value' }];
    bindRecentDiagnosticPage(fresh!, rows);
    traceRecentFirstRow(rows[0]!);
    traceRecentFirstRow(rows[0]!);
    const [first, second, rejected] = [0, 1, 3].map(
      index => report.mock.calls[index]?.[2],
    );
    expect(new Set([first, second, rejected]).size).toBe(3);
    expect(report.mock.calls.map(call => call.slice(0, 3))).toEqual([
      ['source_read', 'started', first],
      ['source_read', 'started', second],
      ['source_read', 'completed', second],
      ['admission', 'unavailable', rejected],
      ['agent_catalog', 'stale_evidence', first],
      ['source_read', 'failed', first],
      ['reproof', 'started', second],
      ['reproof', 'completed', second],
      ['first_row', 'completed', second],
    ]);
    expect(
      report.mock.calls.every(
        (call, i, calls) =>
          call.length === 4 &&
          Number.isSafeInteger(call[3]) &&
          (!i || call[3] >= calls[i - 1]![3]),
      ),
    ).toBe(true);
  } finally {
    NativeModules.OrotProviderDiagnostics = original;
  }
});

test('default mode emits no attempt diagnostics', async () => {
  const original = NativeModules.OrotProviderDiagnostics;
  const report = jest.fn();
  try {
    NativeModules.OrotProviderDiagnostics = {
      enabled: false,
      reportRecentAttempt: report,
    };
    const { signal } = new AbortController();
    startRecentReadAttempt(signal);
    traceRecentReadAttempt(signal, 'admission', 'unavailable');
    await observeRecentReadStage(
      'recent_records_source_read',
      () => true,
      async () => true,
      signal,
    );
    const rows = [{}];
    bindRecentDiagnosticPage(signal, rows);
    traceRecentFirstRow(rows[0]!);
    expect(report).not.toHaveBeenCalled();
  } finally {
    NativeModules.OrotProviderDiagnostics = original;
  }
});
