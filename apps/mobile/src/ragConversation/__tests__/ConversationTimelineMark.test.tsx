import { createDailyReportIdentity } from '@orot/domain';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { ConversationSourcePresentationScopes } from '../../aiFeatures/integration/ConversationSourcePresentationScopes';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { ConversationTaskCard } from '../../storage/conversationTaskCardCodec';
import { ConversationTimelineMark } from '../ConversationTimelineMark';
import type { TimelineMark } from '../joinedHistoryDisplay';

const mockReadEarlierVoiceQuote = jest.fn();
jest.mock('../ConversationSessionsContext', () => ({
  ...jest.requireActual('../ConversationSessionsContext'),
  useOptionalConversationSessions: () => ({
    readEarlierVoiceQuote: mockReadEarlierVoiceQuote,
  }),
}));

const conversation = { id: 'earlier', version: 3 };
const card = (
  task: ConversationTaskCard,
  hasObservedVoiceCaptions?: true,
): TimelineMark => ({
  kind: 'card',
  conversation,
  card: {
    id: 'synthetic-card',
    createdAt: '2026-11-14T00:00:00.000Z',
    revision: 1,
    task,
    ...(hasObservedVoiceCaptions ? { hasObservedVoiceCaptions } : {}),
  },
});
const dailyReport = {
  lookup: jest.fn(),
  start: jest.fn(),
  snapshot: jest.fn(),
};
const draw = (mark: TimelineMark) =>
  render(
    <ConversationSourcePresentationScopes
      services={{ dailyReport } as unknown as AiFeatureServices}
      onOpenSource={jest.fn()}
    >
      <ConversationTimelineMark mark={mark} />
    </ConversationSourcePresentationScopes>,
  );
const phase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
  jest.clearAllMocks();
});
afterEach(() => {
  AppState.currentState = phase;
});

test('the divider has no words and VoiceOver passes over it', async () => {
  await draw({ kind: 'session-start' });
  expect(screen.queryByTestId('conversation-session-start')).toBeNull();
  const rule = screen.getByTestId('conversation-session-start', {
    includeHiddenElements: true,
  });
  expect(rule).toHaveProp('accessibilityElementsHidden', true);
  expect(rule).toBeEmptyElement();
});

test('unreadable rows are one plain sentence without a button or an alert', async () => {
  await draw({ kind: 'unreadable' });
  expect(
    screen.getByText('저장된 대화 일부를 표시할 수 없어요.'),
  ).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a report card without a result shows its day and neither looks up nor starts a report', async () => {
  await draw(
    card({
      kind: 'daily_report',
      identity: createDailyReportIdentity('2026-11-14', 'UTC'),
      reminder: true,
    }),
  );
  expect(screen.getByTestId('daily-report-date')).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
  for (const call of Object.values(dailyReport))
    expect(call).not.toHaveBeenCalled();
});

test('captions of an earlier call are read only on request, from the conversation that holds them', async () => {
  mockReadEarlierVoiceQuote.mockResolvedValue(null);
  await draw(card({ kind: 'voice_end', durationSeconds: 65 }, true));
  expect(screen.getByTestId('conversation-voice-end-marker')).toBeVisible();
  expect(mockReadEarlierVoiceQuote).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button'));
  expect(mockReadEarlierVoiceQuote).toHaveBeenCalledWith({
    conversation,
    marker: 'synthetic-card',
    signal: expect.any(AbortSignal),
  });
});

test('an earlier call without captions offers none', async () => {
  await draw(card({ kind: 'voice_end', durationSeconds: 65 }));
  expect(screen.getByTestId('conversation-voice-end-marker')).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
});
