import { render, screen } from '@testing-library/react-native';
import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createConversationTurnRetention } from '../conversationTurnRetention';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';
import { ConversationTranscriptMessages } from '../ConversationTranscriptMessages';
import { conversationMessageTimestamp } from '../conversationMessageTimestamp';

const { mkdtempSync, rmSync } = require('node:fs') as {
  mkdtempSync(path: string): string;
  rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
};
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { join } = require('node:path') as { join(...parts: string[]): string };

test('saved original timestamps survive a database reopen and label both rendered roles', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-time-'));
  const path = join(directory, 'conversation.sqlite');
  let connection = openSqliteTestDatabase(path);
  const submittedAt = '2026-10-01T10:00:00.000Z';
  try {
    await runMigrations(connection.database);
    let storage = createConversationArtifactStorage(connection.database);
    await storage.createSession('session', await storage.currentGeneration());
    const turn = createConversationTurnRetention({
      sessionId: 'session',
      turnId: 'turn',
      createdAt: submittedAt,
      storage,
    });
    await turn.startRequest('question', new AbortController().signal);
    turn.retainDelivery({ submittedAt });
    await turn.save(
      {
        question: 'question',
        answer: 'answer',
        providerId: 'provider',
        modelId: 'model',
        sources: [],
        citations: [],
      },
      new AbortController().signal,
    );
    const answerAt = turn.answerCreatedAt();
    expect(answerAt).toBeTruthy();
    connection.close();
    connection = openSqliteTestDatabase(path);
    storage = createConversationArtifactStorage(connection.database);
    const page = await conversationSavedHistoryDisplayOption(
      async () => storage,
    )('session', 0, new AbortController().signal);
    expect(page.rows[0]).toMatchObject({
      answerCreatedAt: answerAt,
      delivery: { submittedAt },
    });
    const rows = savedHistoryTranscript(
      [{ row: page.rows[0]!, questionId: -1, answerId: -2 }],
      [],
    );
    const view = await render(
      <ConversationTranscriptMessages
        messages={rows}
        instructions={undefined}
        replyFocus={undefined}
        onLayout={() => {}}
        messageProps={{ onOpenSource: () => {}, onLinkError: () => {} }}
      />,
    );
    expect(
      screen.getByTestId('conversation-message-receipt').props
        .accessibilityLabel,
    ).toContain(conversationMessageTimestamp(submittedAt));
    expect(
      screen.getByTestId('conversation-answer-timestamp').props
        .accessibilityLabel,
    ).toBe(conversationMessageTimestamp(answerAt!));
    expect(JSON.stringify(view.toJSON()).indexOf('question')).toBeLessThan(
      JSON.stringify(view.toJSON()).indexOf('answer'),
    );
    const legacy = savedHistoryTranscript(
      [
        {
          row: {
            kind: 'answer',
            id: 'legacy',
            createdAt: submittedAt,
            question: 'old question',
            answer: 'old answer',
          },
          questionId: -3,
          answerId: -4,
        },
      ],
      [],
    );
    await view.rerender(
      <ConversationTranscriptMessages
        messages={legacy}
        instructions={undefined}
        replyFocus={undefined}
        onLayout={() => {}}
        messageProps={{ onOpenSource: () => {}, onLinkError: () => {} }}
      />,
    );
    expect(screen.queryByTestId('conversation-answer-timestamp')).toBeNull();
  } finally {
    connection.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a committed local clarification keeps its original time on reopening; legacy local outcomes have no invented time', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-local-time-'));
  const path = join(directory, 'conversation.sqlite');
  let connection = openSqliteTestDatabase(path);
  const submittedAt = '2026-10-01T10:00:00.000Z';
  try {
    await runMigrations(connection.database);
    let storage = createConversationArtifactStorage(connection.database);
    await storage.createSession('session', await storage.currentGeneration());
    const turn = createConversationTurnRetention({
      sessionId: 'session',
      turnId: 'local',
      createdAt: submittedAt,
      storage,
    });
    await turn.startRequest('question', new AbortController().signal);
    turn.retainDelivery({ submittedAt });
    await turn.completeLocalClarification!(
      'question',
      new AbortController().signal,
      () => true,
    );
    const answerAt = turn.answerCreatedAt();
    expect(answerAt).toBeTruthy();
    await storage.startRequest({
      id: 'legacy',
      sessionId: 'session',
      sessionVersion: 0,
      question: 'legacy',
      createdAt: '2026-09-30T10:00:00.000Z',
    });
    await storage.completeLocalClarification({
      id: 'legacy',
      sessionId: 'session',
      version: 0,
      question: 'legacy',
      createdAt: '2026-09-30T10:00:00.000Z',
      display: {},
      current: () => true,
      signal: new AbortController().signal,
    });
    connection.close();
    connection = openSqliteTestDatabase(path);
    storage = createConversationArtifactStorage(connection.database);
    const page = await conversationSavedHistoryDisplayOption(
      async () => storage,
    )('session', 0, new AbortController().signal);
    expect(page.rows.find(row => row.id === 'local')).toMatchObject({
      answerCreatedAt: answerAt,
      delivery: { submittedAt },
    });
    expect(page.rows.find(row => row.id === 'legacy')).not.toHaveProperty(
      'answerCreatedAt',
    );
    const rows = savedHistoryTranscript(
      page.rows.map((row, index) => ({
        row,
        questionId: -2 * index - 1,
        answerId: -2 * index - 2,
      })),
      [],
    );
    const view = await render(
      <ConversationTranscriptMessages
        messages={rows}
        instructions={undefined}
        replyFocus={undefined}
        onLayout={() => {}}
        messageProps={{ onOpenSource: () => {}, onLinkError: () => {} }}
      />,
    );
    const timestamps = screen.getAllByTestId('conversation-answer-timestamp');
    expect(timestamps).toHaveLength(1);
    expect(timestamps[0]!.props.accessibilityLabel).toBe(
      conversationMessageTimestamp(answerAt!),
    );
    await view.unmount();
  } finally {
    connection.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
