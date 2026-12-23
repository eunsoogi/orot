import { entryIntentSender } from '../entryIntentSender';
import { consumeConversationEntryForSession } from '../useConversationEntryIntent';
import { createConversationSessions } from '../conversationSessions';
import type { ConversationScreenProps } from '../ConversationScreenProps';

jest.mock('../useConversationEntryIntent', () => ({
  conversationEntryForSession: jest.fn(() => ({
    intent: 'possibilities',
    entryKey: 'entry',
  })),
  consumeConversationEntryForSession: jest.fn(),
}));

beforeEach(() => jest.clearAllMocks());

test.each([false, true])(
  'only a settled, uncancelled turn consumes the entry intent (cancelled: %s)',
  async cancelled => {
    const controller = new AbortController();
    const send: ConversationScreenProps['onSend'] = async () => {
      if (cancelled) controller.abort();
      return { status: 'no_evidence' };
    };
    const store = createConversationSessions();
    await entryIntentSender(store, 1, send)('question', [], controller.signal);
    expect(consumeConversationEntryForSession).toHaveBeenCalledTimes(
      cancelled ? 0 : 1,
    );
    store.dispose();
  },
);

test('keeps the report selected when the turn was dispatched', async () => {
  const store = createConversationSessions();
  const first = {
    identity: {
      kind: 'daily_report' as const,
      key: 'first',
      localDate: '2026-11-10',
      timeZone: 'Asia/Seoul',
    },
    runId: 'first-run',
    revision: 1,
  };
  const second = {
    identity: {
      kind: 'daily_report' as const,
      key: 'second',
      localDate: '2026-11-11',
      timeZone: 'Asia/Seoul',
    },
    runId: 'second-run',
    revision: 2,
  };
  store.selectDailyReport(1, first);
  const send = jest.fn().mockResolvedValue({ status: 'no_evidence' });
  const pending = entryIntentSender(store, 1, send);
  store.selectDailyReport(1, second);
  await pending('question', []);
  expect(send.mock.calls[0][4]).toMatchObject({ dailyReport: first });
  store.dispose();
});

test('an explicit possibility choice is not overwritten by a previous daily report', async () => {
  const { conversationEntryForSession } = jest.requireMock(
    '../useConversationEntryIntent',
  );
  conversationEntryForSession.mockReturnValueOnce({
    intent: 'possibilities',
    entryKey: 'explicit-choice',
  });
  const store = createConversationSessions();
  const report = {
    identity: {
      kind: 'daily_report' as const,
      key: 'synthetic',
      localDate: '2035-01-01',
      timeZone: 'UTC',
    },
    runId: 'synthetic',
    revision: 1,
  };
  store.selectDailyReport(1, report);
  const sender = jest.fn().mockResolvedValue({
    status: 'answer',
    answer: 'Synthetic possibilities',
    citations: [],
  });
  await entryIntentSender(store, 1, sender)('Synthetic choice', []);
  expect(sender.mock.calls[0][4]).toMatchObject({
    intent: 'possibilities',
    dailyReport: report,
  });
  store.dispose();
});
