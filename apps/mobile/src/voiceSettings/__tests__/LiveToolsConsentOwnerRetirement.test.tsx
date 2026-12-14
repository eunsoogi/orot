import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { LiveToolsConsentStatus } from '../LiveToolsConsentStatus';
import * as liveSettings from '../liveResponsesSettings';
import * as ownerState from '../liveResponsesSettingsState';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

afterEach(() => jest.restoreAllMocks());

const states = ['consent-required', 'active', 'unavailable'] as const;
function presentation(
  kind: (typeof states)[number],
  witness: () => boolean,
  subscribe: (listener: () => void) => () => void,
): liveSettings.LiveResponsesSettings {
  if (kind === 'unavailable') return { kind };
  const observed = { current: witness, subscribe, credentialEpoch: 'synth' };
  return kind === 'active'
    ? {
        ...observed,
        kind,
        nativeGrant: {
          backendModel: 'gpt-6-sol',
          grantID: 'synthetic-grant',
          generation: 'synthetic-generation',
        },
      }
    : { ...observed, kind, hasGrant: true, backendModel: 'gpt-6-sol' };
}

test.each([
  ...states.map(kind => [kind, true] as const),
  ['unavailable', false] as const,
])(
  'the %s Turn Off alert cannot revoke a retired presentation (owner switched=%s)',
  async (kind, switchOwner) => {
    let owner = 1;
    let invalidate!: () => void;
    let resolve!: (value: liveSettings.LiveResponsesSettings) => void;
    const subscribe = (listener: () => void) => {
      invalidate = listener;
      return () => {};
    };
    jest
      .spyOn(ownerState, 'captureLiveResponsesOwner')
      .mockImplementation(() => {
        const own = owner;
        return () => owner === own;
      });
    jest
      .spyOn(ownerState, 'observeLiveResponsesSettings')
      .mockReturnValue(subscribe);
    jest
      .spyOn(liveSettings, 'loadLiveResponsesSettings')
      .mockResolvedValueOnce(presentation(kind, () => owner === 1, subscribe))
      .mockReturnValueOnce(
        new Promise(done => {
          resolve = done;
        }),
      );
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const revoke = jest
      .spyOn(liveSettings, 'revokeLiveResponsesSettings')
      .mockResolvedValue();
    await render(
      <LiveToolsConsentStatus
        revision={1}
        reviewDisabled={false}
        onReview={jest.fn()}
      />,
    );
    await fireEvent.press(await screen.findByTestId('live-tools-disable'));
    const confirm = alert.mock.calls[0]?.[2]?.find(
      button => button.style !== 'cancel',
    )?.onPress;
    expect(confirm).toBeDefined();
    await act(async () => {
      if (switchOwner) owner = 2;
      else invalidate();
      // A native alert can answer before the status has had a chance to render.
      confirm?.();
      if (switchOwner) invalidate();
    });
    expect(revoke).not.toHaveBeenCalled();
    expect(screen.queryByTestId('live-tools-disable')).toBeNull();
    expect(screen.queryByTestId('live-tools-review')).toBeNull();
    expect(
      screen.getByTestId('live-tools-consent-status-placeholder', {
        includeHiddenElements: true,
      }),
    ).toBeOnTheScreen();
    await act(() => resolve({ kind: 'off' }));
    expect(
      screen.queryByTestId('live-tools-consent-status-placeholder', {
        includeHiddenElements: true,
      }),
    ).toBeNull();
  },
);

test.each([true, false])(
  'the unavailable status only allows Turn Off for a proven same owner (%s)',
  async owned => {
    jest
      .spyOn(ownerState, 'captureLiveResponsesOwner')
      .mockReturnValue(() => owned);
    jest
      .spyOn(ownerState, 'observeLiveResponsesSettings')
      .mockReturnValue(() => () => {});
    jest
      .spyOn(liveSettings, 'loadLiveResponsesSettings')
      .mockResolvedValueOnce({ kind: 'unavailable' })
      .mockResolvedValueOnce({ kind: 'off' });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const revoke = jest
      .spyOn(liveSettings, 'revokeLiveResponsesSettings')
      .mockResolvedValue();
    await render(
      <LiveToolsConsentStatus
        revision={1}
        reviewDisabled={false}
        onReview={jest.fn()}
      />,
    );
    expect(
      await screen.findByTestId('live-tools-consent-status'),
    ).toBeOnTheScreen();
    if (!owned) {
      expect(screen.queryByTestId('live-tools-disable')).toBeNull();
      expect(revoke).not.toHaveBeenCalled();
      return;
    }
    await fireEvent.press(screen.getByTestId('live-tools-disable'));
    await act(async () => {
      alert.mock.calls[0]?.[2]
        ?.find(button => button.style !== 'cancel')
        ?.onPress?.();
    });
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('live-tools-disable')).toBeNull();
  },
);
