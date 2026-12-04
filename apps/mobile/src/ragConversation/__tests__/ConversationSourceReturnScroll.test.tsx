import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useState } from 'react';
import { AppState, ScrollView } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import { ConversationHistory as MockConversationHistory } from '../ConversationHistory';
import { AiFeatureRoute } from '../../aiFeatures/integration/AiFeatureRoute';
import type { AiFeatureFlowScreenProps } from '../../aiFeatures/integration/AiFeatureFlowScreenTypes';
import { openConversationReadingPosition } from '../openConversationReadingPosition';
import {
  PersonalSourceSheet,
  PersonalSourceSheetStatus,
} from '../../aiFeatures/integration/PersonalSourceSheet';

jest.mock('../openConversationReadingPosition');

const reference: EvidenceReference = {
  sourceKind: 'personal_record',
  sourceId: 'synthetic-source',
  sourceRevision: 'synthetic-revision',
  evidenceId: 'synthetic-evidence',
  evidenceRevision: 'synthetic-revision',
  reviewState: 'unknown',
  effectiveTime: '2026-01-01',
  locator: { title: 'Synthetic source' },
};
const mockMessages = [
  { id: 1, role: 'user' as const, content: 'Synthetic earlier question' },
  {
    id: 2,
    role: 'assistant' as const,
    content: 'Synthetic earlier answer',
    toolMessageId: 'synthetic-earlier-answer',
    citations: [reference],
    localClaimPassages: [
      { text: 'Synthetic earlier answer', identity: reference },
    ],
  },
  { id: 3, role: 'user' as const, content: 'Synthetic latest question' },
  { id: 4, role: 'assistant' as const, content: 'Synthetic latest answer' },
];

test.each(['reader', 'following', 'insert'] as const)(
  'keeps source-return geometry separate from reader intent: %s',
  async mode => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const read = jest.fn(async () => ({ version: 0, position: null }));
    const write = jest.fn();
    jest
      .mocked(openConversationReadingPosition)
      .mockResolvedValue({ read, write });
    const follow = jest.spyOn(ScrollView.prototype, 'scrollToEnd');
    const move = jest.spyOn(ScrollView.prototype, 'scrollTo');
    const open = jest.fn();
    function Fixture({ insert = false }: { insert?: boolean }) {
      const [source, setSource] = useState<EvidenceReference>();
      return (
        <>
          <MockConversationHistory
            messages={
              insert
                ? [
                    ...mockMessages,
                    {
                      id: 5,
                      role: 'user',
                      content: 'Synthetic new user message',
                    },
                  ]
                : mockMessages
            }
            onOpenSource={next => {
              open(next);
              setSource(next);
            }}
            onLinkError={jest.fn()}
            sessionId={4}
            toolSourceSessionId="synthetic-session"
            error=""
            pendingMessage={null}
          />
          {source ? (
            <PersonalSourceSheet close={() => setSource(undefined)}>
              <PersonalSourceSheetStatus unavailable={false} />
            </PersonalSourceSheet>
          ) : null}
        </>
      );
    }
    const mounted = await render(<Fixture />);
    try {
      const history = screen.getByTestId('rag-conversation-history');
      const scroll = (y: number, height: number, contentHeight: number) =>
        fireEvent.scroll(history, {
          nativeEvent: {
            contentOffset: { x: 0, y },
            contentSize: { width: 300, height: contentHeight },
            layoutMeasurement: { width: 300, height },
          },
        });
      const layout = (height: number) =>
        fireEvent(history, 'layout', { nativeEvent: { layout: { height } } });
      await layout(400);
      await fireEvent(
        screen.getByTestId('conversation-message-container'),
        'layout',
        {
          nativeEvent: { layout: { y: 20 } },
        },
      );
      const oldRow = screen.getByTestId('conversation-reading-row-1');
      await fireEvent(oldRow, 'layout', {
        nativeEvent: { layout: { y: 100, height: 100 } },
      });
      await fireEvent(history, 'scrollBeginDrag');
      await scroll(mode === 'following' ? 600 : 156, 400, 1000);
      await fireEvent(history, 'scrollEndDrag');
      if (mode === 'reader') {
        await waitFor(() =>
          expect(write).toHaveBeenCalledWith(
            'synthetic-session',
            0,
            {
              turnId: 'synthetic-earlier-answer',
              role: 'user',
              offset: 36,
              bottom: false,
            },
            expect.any(Function),
          ),
        );
      }

      await fireEvent.press(screen.getByRole('button', { name: /건강 기록/u }));
      const sheet = await screen.findByTestId(
        'conversation-personal-source-sheet',
      );
      expect(open).toHaveBeenCalledWith(reference);
      expect(screen.getByTestId('ai-feature-source-loading')).toBeVisible();

      // An overlay/layout event at the temporary bottom is not a drag.
      await scroll(200, 480, 680);
      follow.mockClear();
      move.mockClear();
      await fireEvent(sheet, 'requestClose');
      expect(
        screen.queryByTestId('conversation-personal-source-sheet'),
      ).toBeNull();
      if (mode === 'insert') await mounted.rerender(<Fixture insert />);

      await layout(400);
      await fireEvent(history, 'contentSizeChange', 300, 1050);
      expect(screen.getByTestId('rag-conversation-history')).toBe(history);
      expect(screen.getByTestId('conversation-reading-row-1')).toBe(oldRow);
      expect(screen.getByText('Synthetic earlier answer')).toBeTruthy();
      if (mode === 'reader') {
        expect(follow).not.toHaveBeenCalled();
        expect(move).not.toHaveBeenCalled();
        expect(write).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledTimes(1);
      } else expect(follow).toHaveBeenCalled();
    } finally {
      await mounted.unmount();
      AppState.currentState = phase;
      follow.mockRestore();
      move.mockRestore();
    }
  },
);

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../aiFeatures/integration/featureServices', () => ({
  createAiFeatureServices: () => ({
    conversationSessionOptions: () => undefined,
    readSource: async () => ({ status: 'unavailable' }),
  }),
}));
jest.mock('../../aiFeatures/integration/AiFeatureFlowScreen', () => ({
  AiFeatureFlowScreen: ({ onOpenSource }: AiFeatureFlowScreenProps) => (
    <MockConversationHistory
      messages={mockMessages}
      onOpenSource={onOpenSource}
      onLinkError={jest.fn()}
      sessionId={4}
      error=""
      pendingMessage={null}
    />
  ),
}));

test('passage source detail Back leaves the previously mounted older transcript at its anchor', async () => {
  const old = AppState.currentState;
  AppState.currentState = 'active';
  const follow = jest.spyOn(ScrollView.prototype, 'scrollToEnd');
  const move = jest.spyOn(ScrollView.prototype, 'scrollTo');
  const view = await render(
    <AiFeatureRoute initialRoute="conversation-follow-up" onBack={jest.fn()} />,
  );
  try {
    const history = screen.getByTestId('rag-conversation-history');
    const scroll = (y: number, height: number, contentHeight: number) =>
      fireEvent.scroll(history, {
        nativeEvent: {
          contentOffset: { x: 0, y },
          contentSize: { width: 300, height: contentHeight },
          layoutMeasurement: { width: 300, height },
        },
      });
    await fireEvent(history, 'scrollBeginDrag');
    await scroll(156, 400, 1000);
    await fireEvent(history, 'scrollEndDrag');
    await fireEvent.press(
      screen.getByRole('button', { name: '1번째 문단의 기록 출처 열기' }),
    );
    expect(await screen.findByTestId('ai-feature-source-detail')).toBeVisible();
    await fireEvent(screen.getByTestId('ai-feature-source-heading'), 'layout');
    expect(
      await screen.findByTestId('ai-feature-source-unavailable'),
    ).toBeVisible();
    await scroll(200, 480, 680);
    follow.mockClear();
    move.mockClear();
    await fireEvent.press(screen.getByTestId('navigation-back'));
    await waitFor(() =>
      expect(screen.queryByTestId('ai-feature-source-detail')).toBeNull(),
    );
    expect(screen.getByTestId('rag-conversation-history')).toBe(history);
    await fireEvent(history, 'layout', {
      nativeEvent: { layout: { height: 400 } },
    });
    await fireEvent(history, 'contentSizeChange', 300, 1050);
    expect(follow).not.toHaveBeenCalled();
    expect(move).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    follow.mockRestore();
    move.mockRestore();
    AppState.currentState = old;
  }
});
