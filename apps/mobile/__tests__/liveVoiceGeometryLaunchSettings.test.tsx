import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { ComponentType } from 'react';
import { AppRegistry, NativeModules } from 'react-native';
import { t } from '../src/i18n';

jest.mock('react-native-get-random-values', () => ({}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const previous = Object.getOwnPropertyDescriptor(
  NativeModules,
  'SettingsManager',
);
Object.defineProperty(NativeModules, 'SettingsManager', {
  configurable: true,
  value: {
    getConstants: () => ({
      settings: {
        OROT_E2E_PROBE: 'live-voice-geometry',
        OROT_LIVE_LONG_TRANSCRIPT: 'YES',
      },
    }),
  },
});
// Load the actual app registration before starting the test body.
const register = jest.spyOn(AppRegistry, 'registerComponent');
require('../e2e/e2eRouterEntry');

afterAll(() => {
  register.mockRestore();
  if (previous) {
    Object.defineProperty(NativeModules, 'SettingsManager', previous);
  } else {
    Reflect.deleteProperty(NativeModules, 'SettingsManager');
  }
});

test('the registered Live probe reads the transcript opt-in from native constants', async () => {
  const priorTestControl = NativeModules.OrotTestControl;
  const navigationSnapshot = jest
    .fn()
    .mockResolvedValueOnce({ transcript: { contentOffset: { y: 42 } } })
    .mockResolvedValueOnce({ transcript: { contentOffset: { y: 0 } } });
  NativeModules.OrotTestControl = { navigationSnapshot };
  try {
    expect(register).toHaveBeenCalledTimes(1);
    const Probe = register.mock.calls[0][1]() as ComponentType;
    await render(<Probe />);

    // The synthetic connection can open even if the transcript opt-in is lost.
    await waitFor(() =>
      expect(
        screen.getByTestId('live-voice-open-readiness', {
          includeHiddenElements: true,
        }),
      ).toHaveProp('accessibilityLabel', 'ready'),
    );
    expect(screen.getByTestId('voice-call-status')).toHaveTextContent(
      t('ragConversation.voice.listeningAutomatically'),
    );
    expect(screen.getByTestId('voice-transcript-scroll')).toBeOnTheScreen();
    expect(
      screen.getAllByTestId('voice-transcript-line', {
        includeHiddenElements: true,
      }),
    ).toHaveLength(12);

    // Two samples from the actual registered fixture must not reuse a stale native result.
    const name = screen.getByTestId('voice-call-assistant-name');
    const receipt = screen.getByTestId('live-voice-geometry-receipt');
    await fireEvent(screen.getByTestId('voice-call-screen'), 'layout', {
      nativeEvent: { layout: { width: 867, height: 633 } },
    });
    await fireEvent(screen.getByTestId('voice-transcript-scroll'), 'layout', {
      nativeEvent: { layout: { width: 600, height: 254 } },
    });
    for (const [observation, y] of [
      [1, 42],
      [2, 0],
    ]) {
      await fireEvent(name, 'touchEnd');
      expect(JSON.parse(receipt.props.accessibilityLabel)).toMatchObject({
        phase: 'listening',
        observation,
        geometry: { transcript: { contentOffset: { y } } },
        reactLayout: {
          shell: { width: 867, height: 633 },
          viewport: { width: 600, height: 254 },
          compact: true,
        },
      });
    }
    expect(navigationSnapshot).toHaveBeenCalledTimes(2);
  } finally {
    NativeModules.OrotTestControl = priorTestControl;
  }
});
