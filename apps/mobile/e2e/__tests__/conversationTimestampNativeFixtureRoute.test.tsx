import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  AccessibilityInfo,
  AppRegistry,
  AppState,
  NativeModules,
} from 'react-native';

// Node already supplies crypto; the React Native bridge polyfill is not needed here.
jest.mock('react-native-get-random-values', () => ({}));

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

// The production entry reads this native launch flag while its module loads.
const previousSettings = NativeModules.SettingsManager;
const { registerConversationVisualProbe } = (() => {
  NativeModules.SettingsManager = {
    getConstants: () => ({
      settings: { OROT_TEST_HISTORY_TIMESTAMP_LABELS: 'YES' },
    }),
  };
  try {
    return jest.requireActual<typeof import('../conversationVisualProbeEntry')>(
      '../conversationVisualProbeEntry',
    );
  } finally {
    NativeModules.SettingsManager = previousSettings;
  }
})();

test('the native timestamp fixture opens History and renders its four iOS observation labels', async () => {
  const previousPhase = AppState.currentState;
  const register = jest
    .spyOn(AppRegistry, 'registerComponent')
    .mockImplementation(name => name);
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  AppState.currentState = 'active';
  try {
    registerConversationVisualProbe(false);
    const rootProvider = register.mock.lastCall?.[1];
    if (!rootProvider)
      throw new Error('The native fixture did not register an app root');
    const Root = rootProvider();
    const app = await render(<Root />);
    try {
      expect(
        screen.queryByTestId('rag-conversation-sessions-toggle'),
      ).toBeNull();
      const historyCommand = screen.getByRole('button', { name: '대화 목록' });
      expect(historyCommand).toHaveProp(
        'testID',
        'conversation-composer-history',
      );
      await fireEvent.press(historyCommand);
      const history = await screen.findByTestId('conversation-history-list');
      expect(history.props.rows).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: 2 })]),
      );
      await fireEvent(history, 'selectSession', { nativeEvent: { id: 2 } });
      expect(await screen.findByText('Recent saved answer')).toBeOnTheScreen();
      const receipts = screen.getAllByTestId('conversation-message-receipt');
      const answers = screen.getAllByTestId('conversation-answer-timestamp');
      expect(receipts).toHaveLength(2);
      expect(answers).toHaveLength(2);
      receipts.forEach((node, i) => {
        const timestamp = ['Jan 2, 2035', '9:15 AM'][i];
        expect(node).toHaveTextContent(timestamp + ' · 보냄');
        expect(node.props.accessibilityLabel.replace(/\s+/g, ' ')).toBe(
          '질문 제출 시각 ' + timestamp + ' · 보냄 ' + timestamp,
        );
      });
      answers.forEach((node, i) => {
        const timestamp = ['Jan 3, 2035', '9:25 AM'][i];
        expect(node).toHaveTextContent(timestamp);
        expect(node.props.accessibilityLabel.replace(/\s+/g, ' ')).toBe(
          timestamp,
        );
      });
    } finally {
      await app.unmount();
    }
  } finally {
    AppState.currentState = previousPhase;
    jest.restoreAllMocks();
  }
});
