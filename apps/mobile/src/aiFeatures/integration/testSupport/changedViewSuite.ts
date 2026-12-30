import { storedRows } from './savedFileConversationFixture';
import type { FileTurnModel } from './selectedFileTurnModels';
import { viewConversation, type ChangePoint } from './viewAnswerFixture';
import { viewAnswer } from './viewAnswerReplies';
import { overviewViews } from './viewAnswerRecords';

const points: readonly ChangePoint[] = [
  'next request',
  'model answers',
  'save',
  'write',
];

/** Every view keeps its answer: what the turn read before the person deleted or
 * edited it is still answered from and saved, and nothing is asked again. Its
 * source no longer opens. Each model has its own file, so that they run beside
 * each other. */
export function describeChangedViews(kind: FileTurnModel) {
  afterEach(() => jest.restoreAllMocks());
  const views = Object.keys(overviewViews);
  describe.each(points)('a record changes before: %s', point => {
    test.each(
      views.flatMap(view =>
        (['delete', 'edit'] as const).map(how => [view, how] as const),
      ),
    )('%s, %s', async (view, how) => {
      const conversation = await viewConversation(kind);
      try {
        const app = await conversation.launch();
        conversation.changeAt(point, view, how);
        const { read, requests } = await app.askView({
          tool: 'local-personal-records',
          view,
        });
        expect(read).toBe(true);
        expect(conversation.sentAfterChange()).toBe(
          point === 'next request' ? 1 : 0,
        );
        // The opening line, the tool call and the answer.
        expect(requests).toHaveLength(3);
        expect(app.session().error).toBe('');
        expect(await storedRows(conversation.database)).toContain(viewAnswer);
        const last = app.shown().at(-1)!;
        expect(last).toMatchObject({
          role: 'assistant',
          content: expect.stringContaining(viewAnswer),
        });
        const [cited] = last.citations ?? [];
        expect(await app.readCited(cited!)).not.toBe('available');
        app.store.dispose();
      } finally {
        await conversation.close();
      }
    });
  });
}
