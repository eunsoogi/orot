import '../testSupport/remoteConversationKeychain';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { createPassiveVisitGeneratedDiscovery } from '../../../agent/visitQuestions/overviewVisitPrefetch';
import { summarizeVisitAnswer } from '../../../storage/testSupport/visitAnswerSummary';
import { withPromptCheckpointFile } from '../../../storage/testSupport/promptCheckpointSessions';
import { setup } from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  answerId,
  answerText,
  bookmarkVisitAnswer,
  isMarkedRewritten,
  named,
  opening,
  removeQuestionList,
  saveVisitAnswer,
  visitBookmarks,
} from '../../../storage/testSupport/visitAnswerWithFiveQuestions';
import { bindOwnedLiveConversationInvocation } from '../../../voiceConversation/ownedLiveConversationInvocation';
import { conversationGeneratedTools } from '../conversationGeneratedTools';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createHealthPatternToolSource } from '../healthPatternSharedTools';
import type { AiFeatureLocalData } from '../localData';
import {
  closedAnswerData,
  selectableModels,
} from '../testSupport/closedAnswerRoutes';
import {
  blocksIn,
  restartedConversation,
} from '../testSupport/restartedConversation';
import { sentAfter } from '../testSupport/visitAnswerRequests';

/** The word is in no other text, also not in what the test asks. */
const word = 'zebra';
const question = `Synthetic request ${word}`;
const { signal } = new AbortController();

/** What a text for a model holds of the answer. */
const heldIn = (text: string) => ({
  question: text.includes(word),
  answer: text.includes(answerText()),
  opening: text.includes('Opening that repeats'),
  questions: named(text),
});
const nothing = {
  question: false,
  answer: false,
  opening: false,
  questions: [],
};

describe.each(selectableModels)('%s', model => {
  test('the next message, the one after it and a lookup from another conversation send nothing of it', async () => {
    const before = await sentAfter(model, async () => {}, { question });
    expect(before).toHaveLength(3);
    for (const text of before)
      expect(heldIn(text)).toMatchObject({ question: true, answer: true });
    const after = await sentAfter(
      model,
      async f => {
        await removeQuestionList(f.db);
        expect(await isMarkedRewritten(f.db)).toBe(true);
      },
      { question },
    );
    expect(after.map(heldIn)).toEqual([nothing, nothing, nothing]);
  });

  test(
    'a new session and its summary send nothing of it',
    () =>
      withPromptCheckpointFile(async path => {
        const app = await restartedConversation(path, model, 1);
        const next = async () => {
          const { outcome, sent } = await app.ask();
          expect(outcome).toMatchObject({ status: 'answer' });
          return { ...heldIn(sent.join()), blocks: blocksIn(sent[0]!).length };
        };
        try {
          await saveVisitAnswer(app, {
            question,
            sessionId: app.session.id,
            createdAt: '2026-12-01T00:30:00.000Z',
            initialResponse: opening,
          });
          expect(await summarizeVisitAnswer(app, `Summary ${word}`)).toBe(true);
          await app.restart();
          expect(await next()).toMatchObject({ question: true, blocks: 1 });
          await removeQuestionList(app.db);
          expect(await next()).toEqual({ ...nothing, blocks: 0 });
          await app.restart();
          expect(await next()).toEqual({ ...nothing, blocks: 0 });
        } finally {
          app.close();
        }
      }),
    120_000,
  );
});

type Tools = (
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
) => Promise<readonly EvidenceSearchTool[]>;
/** The tools that read saved answers, as each feature gives them to a model. */
const features: Record<string, Tools> = {
  Conversation: async (data, registry) =>
    conversationGeneratedTools(data, registry, undefined).tools,
  'a live call': async (data, registry) =>
    bindOwnedLiveConversationInvocation({
      ...{ data, registry, current: () => true, permits: () => true },
      beforeRead: async () => true,
    })!.tools,
  'Visit Questions': async (data, registry) =>
    createPassiveVisitGeneratedDiscovery(data, registry),
  'Health Pattern Finder': async (data, registry) => {
    const provider = { id: 'synthetic', capabilities: { toolCalling: true } };
    const source = createHealthPatternToolSource(async () => data);
    const selected = { provider, remoteProcessing: true };
    return (await source({ selected, registry })).tools;
  },
};

test.each(Object.entries(features))(
  '%s: a lookup gives nothing of it, and a word of it gives the same as a word that is nowhere',
  async (_name, toolsOf) => {
    const f = await setup();
    try {
      await saveVisitAnswer(f, { question, initialResponse: opening });
      await f.save('unrelated');
      const lookUp = async (query: string) => {
        const data = closedAnswerData(f as never);
        const registry = new LocalEvidenceReferenceRegistry();
        const tool = (await toolsOf(data, registry)).find(
          ({ id }) => id === 'local-conversation-artifacts',
        )!;
        const found = await tool.search({
          operationRunId: 'run',
          operationKey: 'lookup',
          input: { query },
          allowedScope: { sourceKinds: ['generated_artifact'] },
          resultLimit: 8,
          maxPayloadBytes: 65_536,
          signal,
        });
        if ('status' in found) throw new Error('The lookup was not permitted.');
        return found;
      };
      const absent = await lookUp('nowhere');
      expect(absent.items).toEqual([]);
      expect(absent.coverage[0]?.gaps).toEqual([]);
      const open = await lookUp(word);
      expect(open.items).toHaveLength(1);
      expect(heldIn(JSON.stringify(open))).toMatchObject({ question: true });

      await removeQuestionList(f.db);
      expect(await lookUp(word)).toEqual(absent);
      const others = await lookUp('Synthetic');
      expect(heldIn(JSON.stringify(others))).toEqual(nothing);
      expect(others.coverage[0]?.gaps).toEqual([]);
    } finally {
      f.close();
    }
  },
);

test('a person can still read it, which is the limit, and its bookmark is gone', async () => {
  const f = await setup();
  try {
    await saveVisitAnswer(f, { question });
    expect(await bookmarkVisitAnswer(f)).toBe(true);
    await removeQuestionList(f.db);
    const discovery = await closedAnswerData(f as never)
      .conversationArtifactDiscovery!(new LocalEvidenceReferenceRegistry());
    expect(await discovery.read(answerId, signal)).toMatchObject({
      content: { question, answer: answerText() },
    });
    expect(await discovery.readForModel(answerId, signal)).toBeNull();
    // A bookmark is what a person can attach to a message for a model.
    expect(
      await visitBookmarks(f.db).listSavedVisitQuestionReferences(),
    ).toEqual([]);
  } finally {
    f.close();
  }
});
