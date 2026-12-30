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

const changed = '기록이 변경되어 답변을 확인하지 못했어요. 다시 시도해 주세요.';
const unsaved = '원본을 확인할 수 없어 답변을 저장하지 못했어요.';
/** Model requests of the whole turn: opening line, tool call and answer. */
const points: readonly [ChangePoint, requests: number, error: string][] = [
  ['next request', 2, changed],
  ['model answers', 3, changed],
  ['save', 3, unsaved],
  ['write', 3, unsaved],
];

afterEach(() => jest.restoreAllMocks());

/** Every view keeps the protection: what a turn used and the person then
 * deletes or edits is not sent again, saved or usable as a source. The view's
 * own check runs before the write, and the stored rows are checked at it, so
 * every view is edited and deleted once at each. Every model meets every point. */
const changes = Object.keys(overviewViews).flatMap(view =>
  (['delete', 'edit'] as const).map(how => ({ view, how })),
);
const rows = (at: typeof points) =>
  pairRows(
    changes,
    fileTurnModels.flatMap(kind =>
      at.map(([point, count, error]) => ({ kind, point, count, error })),
    ),
  ).map(([change, row]) => ({ ...change, ...row }));
test.each([
  ...rows(points.filter(([point]) => point !== 'write')),
  ...rows(points.filter(([point]) => point === 'write')),
])(
  'a record changes before: $point, $view, $how, $kind',
  async ({ view, how, kind, point, count, error }) => {
    const conversation = await viewConversation(kind);
    try {
      const app = await conversation.launch();
      conversation.changeAt(point, view, how);
      const { read, requests } = await app.askView({
        tool: 'local-personal-records',
        view,
      });
      expect(read).toBe(true);
      expect(conversation.sentAfterChange()).toBe(0);
      expect(requests).toHaveLength(count);
      expect(app.session().error).toBe(error);
      expect(await storedRows(conversation.database)).not.toContain(viewAnswer);
      const last = app.shown().at(-1)!;
      // An answer that was complete stays on screen, but its source is gone.
      expect(last.role).toBe(error === unsaved ? 'assistant' : 'user');
      const [cited] = last.citations ?? [];
      expect(Boolean(cited)).toBe(error === unsaved);
      if (cited) expect(await app.readCited(cited)).not.toBe('available');
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);
