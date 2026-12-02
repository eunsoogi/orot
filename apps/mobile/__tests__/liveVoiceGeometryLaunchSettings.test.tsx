import { render, screen, waitFor } from '@testing-library/react-native';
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
});
