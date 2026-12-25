import { createDailyReportIdentity } from '@orot/domain';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { ConversationSourcePresentationScopes } from '../../aiFeatures/integration/ConversationSourcePresentationScopes';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { ConversationTaskCard } from '../../storage/conversationTaskCardCodec';
import { ConversationTimelineMark } from '../ConversationTimelineMark';
import { ConversationTranscriptMessages } from '../ConversationTranscriptMessages';
import { joinedHistoryTranscript } from '../joinedHistoryTranscript';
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

test.each([
  { name: 'without the entry choices', entryChoices: undefined, rules: 1 },
  { name: 'beside the entry choices', entryChoices: <></>, rules: 0 },
])(
  'the first live turn of a new conversation has $rules divider rows $name',
  async ({ entryChoices, rules }) => {
    const { entry } = {
      entry: {
        kind: 'card' as const,
        conversation,
        earlier: true,
        card: { id: 'x', createdAt: '', revision: 1, task: {} } as never,
      },
    };
    const live = [{ id: 1, role: 'user' as const, content: 'Synthetic first' }];
    await render(
      <ConversationTranscriptMessages
        messages={joinedHistoryTranscript(
          [{ entry, markId: -1, questionId: -2, answerId: -3 }],
          live,
        ).slice(-2)}
        entryChoices={entryChoices}
        instructions={undefined}
        replyFocus={undefined}
        onLayout={() => {}}
        messageProps={{ onOpenSource: () => {}, onLinkError: () => {} }}
      />,
    );
    expect(screen.getByText('Synthetic first')).toBeVisible();
    expect(
      screen.queryAllByTestId('conversation-session-start', {
        includeHiddenElements: true,
      }),
    ).toHaveLength(rules);
  },
);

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
