import {
  providerSuccess,
  type LanguageModelRequest,
  type LanguageModelResponse,
  type NativeContextTokenCounter,
} from '@orot/model-runtime';
import { type ConversationSummaryInput } from '@orot/agent-runtime';
import { onDeviceConversationMeter } from './onDeviceConversationMeter';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import type { ProviderSelectionStore } from '../../../providers/selection/types';
import type { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { sessionFixture } from '../../../storage/testSupport/promptCheckpointSessions';
import { createAiFeatureServices } from '../featureServices';
import { localData, selectionStore } from './featureServiceFixtures';
import { parseConversationTextBlocks } from './remoteConversationHttp';

/**
 * Shared fixture for on-device conversation context tests: a stub Apple
 * model that records summary requests, a conversation driver that records
 * what the answer runner receives, and synthetic long sessions. No device,
 * simulator or real model is involved.
 */
export const WINDOW = 4096;
export const modelId = createAppleSelectionOption('available', 4096).modelId;
export const summaryText = 'Synthetic on-device summary.';
const padding = 'detail '.repeat(60);

type Seen = {
  turns: string[];
  summary?: string;
  omitted?: boolean;
};

/** Stub Apple model. `reply` picks the summary text for each request, for
 * example the longest summary the request asked for. With `counter`, the
 * option declares native admission and the provider counts with it. */
export function onDeviceModel(
  window = WINDOW,
  reply: (request: LanguageModelRequest) => string = () => summaryText,
  counter?: NativeContextTokenCounter,
) {
  const requests: LanguageModelRequest[] = [];
  const answers: LanguageModelRequest[] = [];
  let onCall: (() => void) | undefined;
  const isSummary = (request: LanguageModelRequest) =>
    request.messages.some(
      message =>
        message.role === 'system' &&
        typeof message.content === 'string' &&
        message.content.includes('You condense the earlier'),
    );
  const summarize = jest.fn(async (request: LanguageModelRequest) => {
    requests.push(request);
    onCall?.();
    return providerSuccess<LanguageModelResponse>({
      text: reply(request),
      toolCalls: [],
      finishReason: 'complete',
    });
  });
  const generate = jest.fn(async (request: LanguageModelRequest) => {
    if (isSummary(request)) return summarize(request);
    answers.push(request);
    return providerSuccess<LanguageModelResponse>({
      text: JSON.stringify({
        type: 'result',
        value: {
          answerKind: 'conversation',
          answer: 'Synthetic answer.',
          a2uiFrames: [],
        },
        citations: [],
      }),
      toolCalls: [],
      finishReason: 'complete',
    });
  });
  const measured = onDeviceConversationMeter(counter);
  const base = createAppleSelectionOption('available', window, true);
  const option = {
    ...base,
    provider: {
      ...base.provider,
      contextTokenCounter: measured,
      generate,
      stream: undefined,
    },
  };
  return {
    option,
    generate: summarize,
    modelGenerate: generate,
    requests,
    answers,
    measuredRequests: measured.measuredRequests,
    measure: measured.measure,
    interrupt(run: () => void) {
      onCall = run;
    },
  };
}

export function conversation(
  model: ReturnType<typeof onDeviceModel>,
  target: {
    storage: ReturnType<typeof createConversationArtifactStorage>;
    session: { id: string; version: number };
  },
  store: ProviderSelectionStore = selectionStore({
    providerId: APPLE_PROVIDER_ID,
    modelId,
  }),
) {
  const seen: Seen[] = [];
  const authorize = jest.fn(async () => 'authorized' as const);
  const services = createAiFeatureServices(
    { authorize },
    {
      selectedAi: {
        selectionStore: store,
        loadAppleOption: async () => model.option,
      },
      loadLocalData: async () => ({
        ...localData([]).data,
        openConversationArtifactStorage: async () => target.storage,
      }),
      externalQueryConsent: { authorize: async () => 'denied' },
      externalEvidence: { search: async () => ({ status: 'empty' }) },
    },
  );
  return {
    seen,
    authorize,
    async send(signal?: AbortSignal) {
      const before = model.answers.length;
      const outcome = await services.sendRagMessage(
        '고마워요.',
        [],
        signal,
        {
          inputOrigin: 'composer',
          suppressContextualOpening: true,
          retentionSession: target.session,
        },
        { intent: 'conversation', entryKey: 'ordinary' },
      );
      if (model.answers.length > before) {
        const user = model.answers
          .at(-1)!
          .messages.flatMap(message =>
            message.role === 'user' && typeof message.content === 'string'
              ? [message.content]
              : [],
          );
        const payload = parseConversationTextBlocks(user);
        const previous = payload.previousConversation ?? [];
        seen.push({
          turns: (payload.priorDialogue ?? []).map(
            (entry: {
              question?: string;
              questionFromPreviousConversation?: number;
            }) =>
              entry.question ??
              previous[entry.questionFromPreviousConversation!]?.content,
          ),
          ...(payload.priorDialogueSummary
            ? { summary: payload.priorDialogueSummary }
            : {}),
          omitted: payload.priorDialogueOmitted === true,
        });
      }
      return outcome;
    },
  };
}

export async function longSession(
  path: string,
  count: number,
  answer: (n: number) => string = n => `Synthetic answer turn-${n}. ${padding}`,
  ask: (n: number) => string = n => `Synthetic question turn-${n}`,
) {
  const first = await sessionFixture(path);
  for (let n = 1; n <= count; n++) {
    const row = {
      id: `turn-${n}`,
      sessionId: first.session.id,
      createdAt: `2026-12-01T00:${String(n).padStart(2, '0')}:00.000Z`,
      question: ask(n),
    };
    await first.storage.startRequest({ ...row, sessionVersion: 0 });
    await first.storage.append({
      ...row,
      providerId: APPLE_PROVIDER_ID,
      modelId,
      status: 'complete',
      answer: answer(n),
      sources: [],
    });
  }
  return first;
}

export const question = (n: number) => `Synthetic question turn-${n}`;
export const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => question(from + i));
/** Characters the bounded summary request asked for. */
export function askedSummaryCharacters(request: LanguageModelRequest) {
  const instruction = request.messages[0]!;
  if (instruction.role !== 'system')
    throw new Error('Unexpected summary request');
  return Number(
    /at most (\d+) characters/.exec(instruction.content as string)?.[1] ?? NaN,
  );
}
export const summaryInputs = (model: ReturnType<typeof onDeviceModel>) =>
  model.requests.map(r => {
    const data = r.messages[1]!;
    if (data.role !== 'user') throw new Error('Unexpected summary request');
    return JSON.parse(data.content as string) as ConversationSummaryInput;
  });

/** Sends until the checkpoint covers every turn before the latest four. */
export async function compact(
  model: ReturnType<typeof onDeviceModel>,
  target: Parameters<typeof conversation>[1],
  store?: ProviderSelectionStore,
) {
  const live = conversation(model, target, store);
  for (let i = 0; i < 6 && live.seen.at(-1)?.summary === undefined; i++)
    await live.send();
  expect(live.seen.at(-1)!.summary).toBe(summaryText);
  return live;
}
