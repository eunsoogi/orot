import '../../../test-support/mocks/safeArea';
import { act, render, screen } from '@testing-library/react-native';
import { AppButton } from '../../layout/AppButton';
import { LiveToolsConsentStatus } from '../LiveToolsConsentStatus';
import * as liveSettings from '../liveResponsesSettings';
import * as ownerState from '../liveResponsesSettingsState';

afterEach(() => jest.restoreAllMocks());

test('a retained review action cannot open after its settings owner changes', async () => {
  let current = true;
  let retire!: () => void;
  let finish!: (value: liveSettings.LiveResponsesSettings) => void;
  jest
    .spyOn(ownerState, 'captureLiveResponsesOwner')
    .mockReturnValue(() => current);
  jest
    .spyOn(liveSettings, 'loadLiveResponsesSettings')
    .mockResolvedValueOnce({
      kind: 'consent-required',
      backendModel: 'gpt-6-sol',
      credentialEpoch: 'synthetic',
      current: () => current,
      subscribe: listener => {
        retire = listener;
        return () => {};
      },
    })
    .mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve;
      }),
    );
  const onReview = jest.fn();
  await render(
    <LiveToolsConsentStatus
      revision={1}
      reviewDisabled={false}
      onReview={onReview}
    />,
  );
  const review = await screen.findByTestId('live-tools-review');
  // Keep the actual callback after the native view's owner retires; a fireEvent
  // against the removed host alone could not exercise the stale closure.
  let button = review.unstable_fiber;
  while (button && button.type !== AppButton) button = button.return;
  const press = button?.memoizedProps?.onPress as () => void;
  expect(typeof press).toBe('function');
  await act(async () => press());
  expect(onReview).toHaveBeenCalledTimes(1);
  onReview.mockClear();
  await act(async () => {
    current = false;
    press();
    retire();
  });
  expect(onReview).not.toHaveBeenCalled();
  expect(screen.queryByTestId('live-tools-review')).toBeNull();
  await act(() => finish({ kind: 'off' }));
  expect(screen.queryByTestId('live-tools-consent-status')).toBeNull();
});

test('unavailable authority never shows a tool disable or review action', async () => {
  jest
    .spyOn(liveSettings, 'loadLiveResponsesSettings')
    .mockResolvedValue({ kind: 'unavailable' });
  await render(
    <LiveToolsConsentStatus
      revision={1}
      reviewDisabled={false}
      onReview={jest.fn()}
    />,
  );
  expect(await screen.findByTestId('live-tools-consent-status')).toBeVisible();
  expect(screen.queryByTestId('live-tools-disable')).toBeNull();
  expect(screen.queryByTestId('live-tools-review')).toBeNull();
});
