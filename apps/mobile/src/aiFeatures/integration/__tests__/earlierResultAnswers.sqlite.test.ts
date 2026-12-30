import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { storedRows } from '../testSupport/savedFileConversationFixture';
import type { FileTurnModel } from '../testSupport/selectedFileTurnModels';
import {
  viewConversation,
  type ChangePoint,
} from '../testSupport/viewAnswerFixture';
import { earlierResultViews } from '../testSupport/viewAnswerRecords';
import { viewAnswer } from '../testSupport/viewAnswerReplies';
import { pairRows } from '../../../../test-support/pairRows';

afterEach(() => jest.restoreAllMocks());

const kinds: readonly FileTurnModel[] = [
  'on-device',
  'cloud without documents',
];

/** What the app says for an answer from an earlier AI result. */
const fromEarlier = '이전에 생성된 AI 결과를 찾았어요.';
const cases = pairRows(Object.entries(earlierResultViews), kinds).map(
  ([[view, { tool }], kind]) => [view, kind, tool] as const,
);
const start = async (kind: FileTurnModel) => {
  const conversation = await viewConversation(kind, { earlierResults: true });
  const app = await conversation.launch();
  return {
    conversation,
    app,
    saved: async () => (await app.storage.listCompletionIdentities()).length,
  };
};

// The app stores that the tool started while the tool reads. No order is forced.
test.each(cases)(
  'an answer from an earlier %s is given, saved and opened again: %s',
  async (view, kind, tool) => {
    const { conversation, app, saved } = await start(kind);
    try {
      const before = await saved();
      // Saved turns come back in the order of their time.
      jest.setSystemTime(Date.now() + 60_000);
      const { read, requests } = await app.askView({ tool, view });
      expect(read).toBe(true);
      expect(requests.at(-1)).not.toContain(view + '_unavailable');
      expect(app.session().error).toBe('');
      const answer = app.shown().at(-1)!;
      expect(answer.content).toContain(fromEarlier);
      expect(answer.citations).toHaveLength(1);
      expect(await saved()).toBe(before + 1);
      app.store.dispose();

      const next = await conversation.launch();
      expect(next.shown().at(-1)!.content).toBe(answer.content);
      await next.askView();
      expect(next.session().error).toBe('');
      next.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);

const later: readonly ChangePoint[] = [
  'next request',
  'model answers',
  'save',
  'write',
];
describe.each(['edit', 'delete'] as const)('an earlier result: %s', how => {
  test.each(cases)(
    'the answer is saved when %s changes after the read: %s',
    async (view, kind, tool) => {
      for (const point of later) {
        const { conversation, app } = await start(kind);
        try {
          conversation.changeAt(point, view, how);
          const { read } = await app.askView({ tool, view });
          expect({ point, read }).toEqual({ point, read: true });
          expect(conversation.sentAfterChange()).toBe(
            point === 'next request' ? 1 : 0,
          );
          expect(app.session().error).toBe('');
          expect(await storedRows(conversation.database)).toContain(
            fromEarlier,
          );
          app.store.dispose();
        } finally {
          await conversation.close();
        }
      }
    },
    60_000,
  );

  test.each(cases)(
    'the answer uses what exists when %s changed before the read: %s',
    async (view, kind, tool) => {
      const { conversation, app } = await start(kind);
      try {
        conversation.changeAt('read', view, how);
        const { requests } = await app.askView({ tool, view });
        expect(app.session().error).toBe('');
        const answer = app.shown().at(-1)!;
        // Only a Daily Report has a new version to read.
        const replaced = view === 'overview_daily_report' && how === 'edit';
        expect(requests.at(-1)!.includes(view + '_unavailable')).toBe(
          !replaced,
        );
        const text = replaced ? fromEarlier : viewAnswer;
        expect(answer.content).toContain(text);
        expect(answer.citations?.length ?? 0).toBe(replaced ? 1 : 0);
        if (replaced)
          expect(app.registry.resolve(answer.citations![0]!)!.sourceId).toBe(
            'synthetic-report-2',
          );
        expect(await storedRows(conversation.database)).toContain(text);
        app.store.dispose();
      } finally {
        await conversation.close();
      }
    },
  );
});

test.each(kinds)(
  'a Daily Report that was replaced later opens in the version the answer used: %s',
  async kind => {
    const { conversation, app } = await start(kind);
    try {
      const view = 'overview_daily_report';
      await app.askView({ ...earlierResultViews[view], view });
      const [cited] = app.shown().at(-1)!.citations!;
      const opened = await app.press(cited!);
      expect(opened).toContain('synthetic-report-1');
      await conversation.changeView(view, 'edit');
      expect(await app.press(cited!)).toBe(opened);
      await conversation.changeView(view, 'delete');
      expect(await app.press(cited!)).toBe('missing');
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);
