import { storedRows } from './savedFileConversationFixture';
import type { FileTurnModel } from './selectedFileTurnModels';
import { viewConversation, type ChangePoint } from './viewAnswerFixture';
import { viewAnswer } from './viewAnswerReplies';
import { overviewViews } from './viewAnswerRecords';

const changed = '기록이 변경되어 답변을 확인하지 못했어요. 다시 시도해 주세요.';
const unsaved = '원본을 확인할 수 없어 답변을 저장하지 못했어요.';
/** Model requests of the whole turn: opening line, tool call and answer. */
const points: readonly [ChangePoint, requests: number, error: string][] = [
  ['next request', 2, changed],
  ['model answers', 3, changed],
  ['save', 3, unsaved],
  ['write', 3, unsaved],
];

/** Every view keeps the protection: what a turn used and the
 * person then deletes or edits is not sent again, saved or usable as a source.
 * Each model has its own file, so that they run beside each other. */
export function describeChangedViews(kind: FileTurnModel) {
  afterEach(() => jest.restoreAllMocks());
  const views = Object.keys(overviewViews);
  describe.each(points)(
    'a record changes before: %s',
    (point, count, error) => {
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
          expect(conversation.sentAfterChange()).toBe(0);
          expect(requests).toHaveLength(count);
          expect(app.session().error).toBe(error);
          expect(await storedRows(conversation.database)).not.toContain(
            viewAnswer,
          );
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
      });
    },
  );
}
