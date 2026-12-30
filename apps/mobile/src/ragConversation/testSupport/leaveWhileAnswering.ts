import { act, waitFor } from '@testing-library/react-native';
import { providerFailure, providerSuccess } from '@orot/model-runtime';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import {
  modelReply,
  savedWords,
} from '../../aiFeatures/integration/testSupport/rememberingModel';
import { conversationInApp } from './conversationInApp';
import { departingApp } from './departingApp';
import { settle } from './leaveWhileRemembering';
import { submitPossibilityFixture as submit } from './semanticPossibilityBookmarkFixture';

/** The point of one request at which the person leaves the conversation. */
export const leavingStages = [
  'the model is checked',
  'the question is saved',
  'the kind of answer is chosen',
  'the first text is awaited',
  'the answer is streaming',
  'a tool reads records',
  'the answer is being saved',
] as const;
export type LeavingStage = (typeof leavingStages)[number];
export const askedQuestion = '물을 자주 마시면 좋은 점이 뭐야?';
const lookup = 'local-personal-records';
const routeTool = 'propose_conversation_template';

/** One typed question in the mounted app. The request stops at `stage` until
 * `goOn`; the stored rows, model choice and route checks are the app's own. */
export async function leaveWhileAnswering(
  providerId: string,
  stage: LeavingStage,
  input: {
    /** The connection is gone when the model would have answered. */
    readonly connectionLost?: true;
    /** The model chooses this kind of answer instead of an ordinary one. */
    readonly intent?: 'possibilities';
    /** The person asks to remember this fact instead of asking a question. */
    readonly remember?: string;
  } = {},
) {
  let arrived = false;
  let looked = false;
  let holding = true;
  let goOn = () => {};
  const gate = new Promise<void>(resolve => {
    goOn = resolve;
  });
  const pause = async (at: LeavingStage) => {
    if (!holding || at !== stage) return;
    arrived = true;
    await gate;
  };
  const records = localData([]).data;
  let os!: ReturnType<typeof departingApp>;
  const f = await conversationInApp(providerId, {
    automatic: false,
    model: {
      settingsConsent: true,
      ...(stage === 'the answer is streaming' && {
        onStreaming: () => pause('the answer is streaming'),
      }),
      data: {
        async readCandidates(...query) {
          if (looked) await pause('a tool reads records');
          return records.readCandidates(...query);
        },
      },
    },
    execution: display => {
      os = departingApp(display.move);
      return os.execution;
    },
    sender: send => (question, history, signal, observer, entry) =>
      send(
        question,
        history,
        signal,
        observer?.onRetentionCandidate
          ? {
              ...observer,
              async onRetentionCandidate(...saved) {
                await pause('the answer is being saved');
                return observer.onRetentionCandidate!(...saved);
              },
            }
          : observer,
        entry,
      ),
  });
  await f.ready();
  const offered: string[][] = [];
  let asked = 0;
  let first = 0;
  f.model.generate.mockImplementation(async sent => {
    const names = (sent.tools ?? []).map(tool => tool.name);
    offered.push(names);
    if (names.includes(routeTool)) {
      await pause('the kind of answer is chosen');
      return providerSuccess({
        text: '',
        finishReason: 'tool_calls' as const,
        toolCalls: [
          {
            id: 'route',
            name: routeTool,
            arguments: {
              intent: input.intent ?? 'ordinary',
              urgency: 'not-urgent',
            },
          },
        ],
      }) as never;
    }
    if (stage === 'a tool reads records' && !looked && names.includes(lookup)) {
      looked = true;
      return providerSuccess({
        text: '',
        finishReason: 'tool_calls' as const,
        toolCalls: [{ id: 'lookup', name: lookup, arguments: { query: '물' } }],
      }) as never;
    }
    asked += 1;
    await pause('the first text is awaited');
    if (input.connectionLost)
      return providerFailure({
        code: 'provider_unavailable',
        message: 'Synthetic connection loss.',
        retryable: false,
        connectivity: 'offline',
      }) as never;
    return providerSuccess({
      text: JSON.stringify({
        type: 'result',
        value: {
          answerKind: 'conversation',
          answer: modelReply,
          ...(input.remember && { changes: [savedWords(input.remember)] }),
        },
        citations: [],
      }),
      finishReason: 'complete' as const,
      toolCalls: [],
    }) as never;
  });
  const start = f.storage.startRequest.bind(f.storage);
  jest.spyOn(f.storage, 'startRequest').mockImplementation(async (...args) => {
    await pause('the question is saved');
    return start(...args);
  });
  const check = f.modelCheck.getMockImplementation()!;
  f.modelCheck.mockImplementation(async () => {
    await pause('the model is checked');
    return check();
  });
  await submit(
    input.remember ? `${input.remember} 이 병을 기억해 줘.` : askedQuestion,
  );
  await settle();
  return {
    ...f,
    os,
    offered,
    asked: () => asked,
    arrived: () => arrived,
    async goOn() {
      holding = false;
      goOn();
      await settle();
    },
    async happens(change: () => unknown) {
      await act(async () => {
        await change();
      });
      await settle();
    },
    answered: () => waitFor(() => expect(f.session().busy).toBe(false)),
    /** The person opens another conversation, and later this one again. */
    async openOther() {
      first = f.conversations().getSnapshot().activeId;
      const other = 'synthetic-other-conversation';
      await f.storage.createSession(other, await f.storage.currentGeneration());
      await f
        .conversations()
        .attachExisting(other, 0, '2026-11-17T00:00:00.000Z');
      expect(f.conversations().getSnapshot().activeId).not.toBe(first);
    },
    openFirst: () => f.conversations().select(first),
    requests: async () =>
      (
        await f.database.execute(
          'SELECT status FROM conversation_requests ORDER BY rowid',
        )
      ).rows.map(row => row.status),
    savedAnswers: async () =>
      (
        await f.database.execute(
          'SELECT result_json FROM conversation_artifacts ORDER BY rowid',
        )
      ).rows.map(row => String(row.result_json)),
  };
}
