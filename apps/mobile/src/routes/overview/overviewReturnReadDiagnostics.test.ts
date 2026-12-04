import { NativeModules } from 'react-native';
import { observeOverviewReturnRead } from './overviewReturnReadDiagnostics';

test('pairs overlapping read attempts and records only accepted publication', async () => {
  const previous = NativeModules.OrotProviderDiagnostics;
  const report = jest.fn();
  NativeModules.OrotProviderDiagnostics = { enabled: true, report };
  const blockers: Array<() => void> = [];
  const read = (publish: (value: string) => void) =>
    new Promise<void>(resolve => {
      blockers.push(() => {
        publish('synthetic private value');
        resolve();
      });
    });
  try {
    const accepted = observeOverviewReturnRead(() => true, read);
    const rejected = observeOverviewReturnRead(() => false, read);
    blockers[1]();
    await rejected;
    blockers[0]();
    await accepted;
    const firstAttempt = report.mock.calls[0][2];
    const secondAttempt = report.mock.calls[1][2];
    expect(firstAttempt).not.toBe(secondAttempt);
    expect(report.mock.calls).toEqual([
      ['overview_return_read', 'read_started', firstAttempt],
      ['overview_return_read', 'read_started', secondAttempt],
      ['overview_return_read', 'read_finished', secondAttempt],
      ['overview_return_read', 'publication', firstAttempt],
      ['overview_return_read', 'read_finished', firstAttempt],
    ]);
  } finally {
    NativeModules.OrotProviderDiagnostics = previous;
  }
});
