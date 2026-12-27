import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { t } from '../../i18n';
import {
  ownedPatternScreenFixture,
  rows,
} from './testSupport/ownedPatternScreenFixture';

afterEach(() => jest.restoreAllMocks());

test('leaving the screen while many records are compared shows and saves nothing', async () => {
  const f = ownedPatternScreenFixture();
  try {
    // 20 sleep records a night for 8 weeks.
    const storage = await f.mount('dense', 20);
    await waitFor(() => expect(rows().length).toBeGreaterThanOrEqual(3));
    await fireEvent.press(
      screen.getByRole('tab', {
        name: t('healthPatterns.period', { weeks: 8 }),
      }),
    );
    await waitFor(() => expect(f.summary).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(rows()).toHaveLength(4));
    const register =
      LocalEvidenceReferenceRegistry.prototype.registerSensitiveIdentifier;
    let handled = 0;
    let remaining: number | undefined;
    const left = Promise.withResolvers<void>();
    jest
      .spyOn(
        LocalEvidenceReferenceRegistry.prototype,
        'registerSensitiveIdentifier',
      )
      .mockImplementation(function (
        this: LocalEvidenceReferenceRegistry,
        value,
      ) {
        if (handled++ === 0)
          setTimeout(() => {
            const before = handled;
            screen.unmount().then(() => {
              remaining = handled - before;
              left.resolve();
            }, left.reject);
          }, 0);
        return register.call(this, value);
      });
    const sleep = rows().find(row =>
      /수면/u.test(String(row.props.accessibilityLabel)),
    )!;
    await fireEvent.press(sleep);
    await waitFor(() => expect(f.launch).toHaveBeenCalledTimes(1));
    await left.promise;
    const outcome = await act(async () => f.launch.mock.results[0]!.value);
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(remaining).toBe(0);
    expect(f.generate).not.toHaveBeenCalled();
    expect(await storage.listCompletionIdentities()).toEqual([]);
    expect(screen.queryByTestId('health-pattern-result')).toBeNull();
  } finally {
    await f.close();
  }
});
