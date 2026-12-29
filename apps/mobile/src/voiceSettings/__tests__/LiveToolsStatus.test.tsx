import '../../../test-support/mocks/safeArea';
import { act, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { LiveToolsStatus } from '../LiveToolsStatus';
import * as liveSettings from '../liveResponsesSettings';
import * as ownerState from '../liveResponsesSettingsState';
import { beginVoiceSettingsMutation } from '../voiceConsentIdentity';

afterEach(() => jest.restoreAllMocks());
const unavailable = () =>
  screen.queryByText(t('modelSettings.liveResponsesUnavailable'));

test('only settings that could not be read are reported, until their owner changes', async () => {
  let changed!: () => void;
  jest
    .spyOn(ownerState, 'captureLiveResponsesOwner')
    .mockReturnValue(() => true);
  jest
    .spyOn(ownerState, 'observeLiveResponsesSettings')
    .mockReturnValue(listener => {
      changed = listener;
      return () => undefined;
    });
  const load = jest
    .spyOn(liveSettings, 'loadLiveResponsesSettings')
    .mockResolvedValueOnce({ kind: 'unavailable' })
    .mockResolvedValue({ kind: 'off' });
  await render(<LiveToolsStatus revision={1} />);
  expect(await screen.findByTestId('live-tools-status')).toBeVisible();
  expect(unavailable()).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
  await act(async () => changed());
  expect(load).toHaveBeenCalledTimes(2);
  expect(unavailable()).toBeNull();
});

test('a missing consent shows no line and no button', async () => {
  jest.spyOn(liveSettings, 'loadLiveResponsesSettings').mockResolvedValue({
    kind: 'consent-required',
    backendModel: 'gpt-6-sol',
    credentialEpoch: 'synthetic',
    current: () => true,
    subscribe: () => () => undefined,
  });
  await render(<LiveToolsStatus revision={1} />);
  await act(async () => undefined);
  expect(screen.toJSON()).toBeNull();
});

test('a read during a save reports nothing and is repeated when the save ends', async () => {
  const load = jest
    .spyOn(liveSettings, 'loadLiveResponsesSettings')
    .mockResolvedValueOnce({ kind: 'off' })
    .mockResolvedValueOnce({ kind: 'unavailable' })
    .mockResolvedValue({ kind: 'off' });
  await render(<LiveToolsStatus revision={1} />);
  let finish!: () => void;
  await act(async () => {
    finish = beginVoiceSettingsMutation(false);
  });
  expect(load).toHaveBeenCalledTimes(2);
  expect(unavailable()).toBeNull();
  await act(async () => finish());
  expect(load).toHaveBeenCalledTimes(3);
  expect(unavailable()).toBeNull();
});

test('a save that ends while the settings are read does not leave the line', async () => {
  let answer!: (value: liveSettings.LiveResponsesSettings) => void;
  const load = jest
    .spyOn(liveSettings, 'loadLiveResponsesSettings')
    .mockReturnValueOnce(
      new Promise(resolve => {
        answer = resolve;
      }),
    )
    .mockResolvedValue({ kind: 'off' });
  await render(<LiveToolsStatus revision={1} />);
  await act(async () => {
    beginVoiceSettingsMutation(false)();
    answer({ kind: 'unavailable' });
  });
  expect(load).toHaveBeenCalledTimes(2);
  expect(unavailable()).toBeNull();
});
