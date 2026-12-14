import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import type {
  ConversationToolEvent,
  EvidenceReference,
} from '@orot/agent-runtime';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { ConversationWorkspace } from '../ConversationWorkspace';
import { ConversationToolEvents } from '../ConversationToolEvents';
import { conversationToolEventFixtures } from '../testSupport/conversationToolEventFixtures';

jest.mock('../useConversationWorkspaceBounds', () => ({
  useConversationWorkspaceBounds: () => ({
    plan: {
      visible: true,
      height: 800,
      top: 0,
      leading: 0,
      gap: 0,
      activityWidth: 360,
      transcriptWidth: 640,
    },
  }),
}));
jest.mock('../../assistantAppearance/FloatingAssistantSurface', () => ({
  FloatingAssistantSurface: ({ children }: { children: React.ReactNode }) =>
    children,
}));

const baseEvent = conversationToolEventFixtures[0]!;
const event: ConversationToolEvent = {
  ...baseEvent,
  resultSummary: { referenceCount: 6 },
  sources: Array.from({ length: 6 }, (_, index) => ({
    ...baseEvent.sources[0]!,
    sourceId: 'record-' + index,
    evidenceId: 'alias-' + index,
  })),
};
const toggle = 'rag-tool-event-synthetic-run-tool-1-toggle';
const details = 'rag-tool-event-synthetic-run-tool-1-details';

test('keeps all inline and sidebar source rows rounded without a persistent stroke and still checks exact opening proof', async () => {
  const onOpenSource = jest.fn();
  const onLinkError = jest.fn();
  const resolveToolSource = jest.fn(
    async (
      source: (typeof event.sources)[number],
    ): Promise<EvidenceReference | undefined> =>
      source === event.sources[4]
        ? {
            ...source,
            reviewState: 'unknown',
            effectiveTime: null,
            locator: { kind: 'synthetic' },
          }
        : undefined,
  );
  const actions = {
    onOpenSource,
    onLinkError,
    resolveToolSource,
    toolSourceSessionId: 'synthetic-session',
  };
  await render(
    <ConversationWorkspace
      sourceActions={actions}
      session={{
        id: 42,
        title: '합성 대화',
        draft: '',
        busy: false,
        pendingMessage: null,
        error: '',
        createdAt: '2026-12-12',
        messages: [
          {
            id: 1,
            role: 'assistant',
            content: '완료',
            toolMessageId: 'synthetic-turn',
            toolEvents: [event],
          },
        ],
      }}
    >
      <ConversationToolEvents
        {...actions}
        events={[event]}
        messageId="inline"
        durableMessageId="inline"
        sessionId="inline"
        allowSourceActions
      />
    </ConversationWorkspace>,
  );
  const pane = within(screen.getByTestId('conversation-activity-pane'));
  const transcript = within(screen.getByTestId('conversation-transcript-pane'));
  await fireEvent.press(pane.getByTestId(toggle));
  await fireEvent.press(transcript.getByTestId(toggle));
  expect(pane.getByTestId(toggle).props.accessibilityState.expanded).toBe(true);
  expect(pane.getByTestId(details)).toHaveStyle({
    borderTopWidth: 1,
    borderTopColor: appColors.border,
  });
  expect(transcript.getByTestId(details)).toHaveStyle({ borderTopWidth: 1 });
  const sourceLabel = /원문 출처 확인/u;
  const rows = pane.getAllByRole('button', { name: sourceLabel });
  const inlineRows = transcript.getAllByRole('button', { name: sourceLabel });
  expect(rows).toHaveLength(6);
  expect(inlineRows).toHaveLength(6);
  for (const row of [...rows, ...inlineRows]) {
    expect(row).toHaveStyle({
      borderWidth: 0,
      minHeight: 44,
      borderRadius: appRadii.md,
      backgroundColor: appColors.surface,
    });
    expect(row.props.accessibilityState.disabled).toBe(false);
  }
  await fireEvent.press(rows[4]!);
  expect(resolveToolSource).toHaveBeenCalledWith(
    event.sources[4],
    expect.any(AbortSignal),
    {
      sessionId: 'synthetic-session',
      operationRunId: event.operationRunId,
      callId: event.callId,
    },
  );
  expect(onOpenSource).toHaveBeenCalledWith(
    expect.objectContaining({ evidenceId: 'alias-4' }),
  );
  await fireEvent.press(rows[5]!);
  expect(onOpenSource).toHaveBeenCalledTimes(1);
  expect(onLinkError).toHaveBeenCalledTimes(1);
  expect(pane.getByRole('alert')).toBeVisible();
});
