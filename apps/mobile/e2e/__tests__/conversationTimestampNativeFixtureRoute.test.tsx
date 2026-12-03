import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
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
      const rows = screen.getAllByTestId(/^conversation-reading-row-/);
      for (const { body, timestamp, question } of [
        {
          body: 'Older saved question',
          timestamp: 'Jan 2, 2035',
          question: true,
        },
        {
          body: 'Older saved answer',
          timestamp: 'Jan 3, 2035',
          question: false,
        },
        { body: 'Recent saved question', timestamp: '9:15 AM', question: true },
        { body: 'Recent saved answer', timestamp: '9:25 AM', question: false },
      ]) {
        const owningRows = rows.filter(row => within(row).queryByText(body));
        expect(owningRows).toHaveLength(1);
        const timestampNode = within(owningRows[0]).getByTestId(
          question
            ? 'conversation-message-receipt'
            : 'conversation-answer-timestamp',
        );
        const visible = question ? timestamp + ' · 보냄' : timestamp;
        const label = question
          ? '질문 제출 시각 ' + visible + ' ' + timestamp
          : visible;
        expect(timestampNode).toHaveTextContent(visible);
        expect(
          timestampNode.props.accessibilityLabel.replace(/\s+/g, ' '),
        ).toBe(label);
      }
    } finally {
      await app.unmount();
    }
  } finally {
    AppState.currentState = previousPhase;
    jest.restoreAllMocks();
  }
});
