import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import type { EvidenceChunk } from '@orot/rag';
import {
  citingQuestion,
  removeCited,
  saveCitingQuestion,
} from '../../../voiceConversation/testSupport/citingQuestion';
import { fileTurnModels } from '../testSupport/selectedFileTurnModels';
import { viewConversation } from '../testSupport/viewAnswerFixture';
import { viewFixtures } from '../testSupport/viewAnswerRecords';
import { viewAnswer } from '../testSupport/viewAnswerReplies';

// Each case opens the app over a real database, which takes long on a busy runner.
jest.setTimeout(60_000);
afterEach(() => jest.restoreAllMocks());

// A plain search of the records names no view.
const search = 'plain-search';
beforeAll(() =>
  Object.assign(viewFixtures, {
    [search]: { arguments: { query: citingQuestion.marker, view: undefined } },
  }),
);
afterAll(() => Reflect.deleteProperty(viewFixtures, search));

type Conversation = Awaited<ReturnType<typeof viewConversation>>;

/** One turn whose lookup finds the question first. */
async function askAboutQuestion(conversation: Conversation) {
  const app = await conversation.launch();
  const first = ({ text }: EvidenceChunk) =>
    text.includes(citingQuestion.marker) ? 0 : 1;
  jest
    .mocked(app.data.rag.search)
    .mockImplementation(
      async (_query, chunks) =>
        [...chunks]
          .sort((a, b) => first(a) - first(b))
          .map(chunk => ({ chunk, score: 1 })) as never,
    );
  const { read, requests } = await app.askView({
    tool: 'local-personal-records',
    view: search,
  });
  expect(read).toBe(true);
  return { app, sent: requests.join('\n') };
}

test.each(fileTurnModels)(
  'a turn that finds a question over an Apple Health sample answers with its sources and saves: %s',
  async kind => {
    const conversation = await viewConversation(kind);
    try {
      await saveCitingQuestion(
        conversation.records,
        'a heart rate from Apple Health',
        'visit-1',
      );
      const { app, sent } = await askAboutQuestion(conversation);
      expect(app.session().error).toBe('');
      expect(sent).toContain(citingQuestion.text);
      const answer = app.shown().at(-1)!;
      expect(answer.content).toContain(viewAnswer);
      expect(answer.citations).toHaveLength(1);
      const cited = answer.citations![0]!;
      expect(await app.readCited(cited)).toBe('available');
      expect(await app.press(cited)).toContain(citingQuestion.text);
      expect(await app.storage.listCompletionIdentities()).toHaveLength(1);
      app.store.dispose();

      const next = await conversation.launch();
      expect(next.shown().map(row => row.content)).toEqual(
        app.shown().map(row => row.content),
      );
      next.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);

test.each(fileTurnModels)(
  'a turn answers from the other records when the sample is gone: %s',
  async kind => {
    const conversation = await viewConversation(kind);
    try {
      const row = await saveCitingQuestion(
        conversation.records,
        'a heart rate from Apple Health',
        'visit-1',
      );
      await removeCited(conversation.records, row);
      const { app, sent } = await askAboutQuestion(conversation);
      expect(app.session().error).toBe('');
      expect(sent).not.toContain(citingQuestion.text);
      const answer = app.shown().at(-1)!;
      expect(answer.content).toContain(viewAnswer);
      expect(answer.citations).toHaveLength(1);
      expect(await app.storage.listCompletionIdentities()).toHaveLength(1);
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);

test.each(fileTurnModels)(
  'a turn is refused when the sample is deleted after the lookup: %s',
  async kind => {
    const conversation = await viewConversation(kind);
    try {
      const row = await saveCitingQuestion(
        conversation.records,
        'a heart rate from Apple Health',
        'visit-1',
      );
      conversation.runAt('model answers', () =>
        removeCited(conversation.records, row),
      );
      const { app } = await askAboutQuestion(conversation);
      expect(app.session().error).toBe(
        '기록이 변경되어 답변을 확인하지 못했어요. 다시 시도해 주세요.',
      );
      expect(await app.storage.listCompletionIdentities()).toEqual([]);
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);
