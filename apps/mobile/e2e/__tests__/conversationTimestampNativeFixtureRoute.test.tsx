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
      const rows = screen.getAllByTestId(/^conversation-reading-row-/);
      const expected = [
        {
          id: -1,
          body: 'Older saved question',
          timestamp: 'Jan 2, 2035',
          question: true,
        },
        {
          id: -2,
          body: 'Older saved answer',
          timestamp: 'Jan 3, 2035',
          question: false,
        },
        {
          id: -3,
          body: 'Recent saved question',
          timestamp: '9:15 AM',
          question: true,
        },
        {
          id: -4,
          body: 'Recent saved answer',
          timestamp: '9:25 AM',
          question: false,
        },
      ].map(({ id, body, timestamp, question }) => {
        const kind = question
          ? 'conversation-message-receipt'
          : 'conversation-answer-timestamp';
        const visible = question ? timestamp + ' · 보냄' : timestamp;
        const label = question
          ? '질문 제출 시각 ' + visible + ' ' + timestamp
          : visible;
        const testID = `${kind}-${id}`;
        const row = screen.getByTestId(`conversation-reading-row-${id}`);
        expect(
          rows.filter(candidate => within(candidate).queryByText(body)),
        ).toEqual([row]);
        expect(within(row).getByTestId(testID)).toHaveTextContent(visible);
        return { testID, label };
      });
      const observed = screen
        .getAllByTestId(
          /^conversation-(message-receipt|answer-timestamp)--[0-9]+$/,
        )
        .map(node => ({
          testID: node.props.testID,
          label: node.props.accessibilityLabel.replace(/\s+/g, ' '),
        }));

      // Match the native query: identifier cardinality and content are checked separately.
      const matches = (nodes: typeof observed) =>
        expected.every(({ testID, label }) => {
          const matching = nodes.filter(node => node.testID === testID);
          return matching.length === 1 && matching[0].label === label;
        });
      expect(observed).toHaveLength(4);
      expect(matches(observed)).toBe(true);
      expect(matches([...observed].reverse())).toBe(true);
      for (const [left, right] of [
        [0, 2],
        [1, 3],
        [0, 1],
      ]) {
        const swapped = [...observed];
        swapped[left] = { ...observed[left], label: observed[right].label };
        swapped[right] = { ...observed[right], label: observed[left].label };
        expect(matches(swapped)).toBe(false);
      }
      expect(matches(observed.slice(1))).toBe(false);
      expect(matches([...observed, observed[0]])).toBe(false);
    } finally {
      await app.unmount();
    }
  } finally {
    AppState.currentState = previousPhase;
    jest.restoreAllMocks();
  }
});
