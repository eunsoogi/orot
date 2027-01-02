import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { storedRows } from '../testSupport/savedFileConversationFixture';
import { fileTurnModels } from '../testSupport/selectedFileTurnModels';
import {
  viewConversation,
  type ChangePoint,
} from '../testSupport/viewAnswerFixture';
import { viewAnswer } from '../testSupport/viewAnswerReplies';
import { overviewViews } from '../testSupport/viewAnswerRecords';
import { pairRows } from '../../../../test-support/pairRows';

const points: readonly ChangePoint[] = [
  'next request',
  'model answers',
  'save',
  'write',
];

afterEach(() => jest.restoreAllMocks());

/** Every view keeps its answer: what the turn read before the person deleted or
 * edited it is still answered from and saved, and nothing is asked again. Its
 * source no longer opens. Every view is edited and deleted at each side of the
 * save, and every model meets every point. */
const changes = Object.keys(overviewViews).flatMap(view =>
  (['delete', 'edit'] as const).map(how => ({ view, how })),
);
const rows = (at: typeof points) =>
  pairRows(
    changes,
    fileTurnModels.flatMap(kind => at.map(point => ({ kind, point }))),
  ).map(([change, row]) => ({ ...change, ...row }));
test.each([
  ...rows(points.filter(point => point !== 'write')),
  ...rows(points.filter(point => point === 'write')),
])(
  'a record changes before: $point, $view, $how, $kind',
  async ({ view, how, kind, point }) => {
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
  },
);
