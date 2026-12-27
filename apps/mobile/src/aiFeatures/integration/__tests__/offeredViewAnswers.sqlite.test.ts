import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import type { EvidenceReference } from '@orot/agent-runtime';
import { revalidateWithLocalDeletionGuard } from '../deletionAwareEvidence';
import { fileTurnModels } from '../testSupport/selectedFileTurnModels';
import { offeredViews, viewAnswer } from '../testSupport/viewAnswerReplies';
import { viewConversation } from '../testSupport/viewAnswerFixture';
import {
  earlierResultViews,
  overviewViews,
} from '../testSupport/viewAnswerRecords';

// Each case opens the app twice over a real database, which takes long on a busy runner.
jest.setTimeout(60_000);
afterEach(() => jest.restoreAllMocks());

const signal = new AbortController().signal;
const personal = 'local-personal-records';
const cases = fileTurnModels.flatMap(kind =>
  Object.keys(overviewViews).map(view => [view, kind] as const),
);

test.each(cases)(
  'an answer from %s is shown and saved when nothing changed: %s',
  async (view, kind) => {
    const conversation = await viewConversation(kind);
    try {
      const app = await conversation.launch();
      const { read } = await app.askView({ tool: personal, view });
      expect(read).toBe(true);
      expect(app.session().error).toBe('');
      const answer = app.shown().at(-1)!;
      expect(answer.content).toContain(viewAnswer);
      expect(answer.citations).toHaveLength(1);
      expect(await app.readCited(answer.citations![0]!)).toBe('available');
      const [saved] = await app.storage.listCompletionIdentities();
      expect(saved).toBeDefined();
      app.store.dispose();

      // The app opens again with the same answer and can go on from it.
      const next = await conversation.launch();
      expect(next.shown().map(row => row.content)).toEqual(
        app.shown().map(row => row.content),
      );
      await next.askView();
      expect(next.session().error).toBe('');
      next.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);

test.each(fileTurnModels)(
  'every view in the tool definitions of a turn gets its answer: %s',
  async kind => {
    const conversation = await viewConversation(kind, { earlierResults: true });
    try {
      const app = await conversation.launch();
      const plain = await app.askView();
      // Read from what the model received, so a view that is added later is
      // asked for here before anyone lists it.
      const offered = offeredViews(plain.requests.at(-1)!);
      expect(offered.map(({ view }) => view)).toEqual(
        expect.arrayContaining(
          Object.keys({ ...overviewViews, ...earlierResultViews }),
        ),
      );
      for (const step of offered) {
        const { read, requests } = await app.askView(step);
        const answer = app.shown().at(-1)!;
        expect({
          ...step,
          read,
          error: app.session().error,
          answered: answer.content.includes(
            Object.hasOwn(earlierResultViews, step.view)
              ? '이전에 생성된 AI 결과를 찾았어요.'
              : viewAnswer,
          ),
          cited: answer.citations?.length ?? 0,
          empty: requests.at(-1)!.includes(step.view + '_unavailable'),
        }).toEqual({
          ...step,
          read: true,
          error: '',
          answered: true,
          cited: 1,
          empty: false,
        });
      }
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
  60_000,
);

test('the deletion check refuses a source kind without a case and a receipt that does not match', async () => {
  const conversation = await viewConversation('on-device');
  try {
    const app = await conversation.launch();
    const accepts = async (reference: EvidenceReference) => {
      const ownCheck = jest.fn(async () => true);
      const accepted = await revalidateWithLocalDeletionGuard(
        [reference],
        signal,
        ownCheck,
        value => value,
      );
      expect(ownCheck).toHaveBeenCalledTimes(accepted ? 1 : 0);
      return accepted;
    };
    for (const view of Object.keys(overviewViews)) {
      await app.askView({ tool: personal, view });
      const [cited] = app.shown().at(-1)!.citations!;
      const source = app.registry.resolve(cited!)!;
      const locator = source.locator as Record<string, string>;
      expect(await accepts(source)).toBe(true);
      expect(
        await accepts({
          ...source,
          locator: { ...locator, kind: 'overview_without_a_case' },
        }),
      ).toBe(false);
      expect(await accepts({ ...source, evidenceId: 'another-record' })).toBe(
        false,
      );
    }
    app.store.dispose();
  } finally {
    await conversation.close();
  }
}, 60_000);
