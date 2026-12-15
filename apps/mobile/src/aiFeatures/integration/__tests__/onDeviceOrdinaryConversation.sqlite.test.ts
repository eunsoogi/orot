import '../testSupport/remoteConversationKeychain';
import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { t } from '../../../i18n';
import { withPromptCheckpointFile } from '../../../storage/testSupport/promptCheckpointSessions';
import { createAiFeatureServices } from '../featureServices';
import { localData, selectionStore } from '../featureServiceFixtures';
import {
  longSession,
  modelId,
  onDeviceModel,
  question,
} from '../testSupport/onDeviceConversationFixture';

/**
 * An ordinary composer send on the on-device model goes through the compact
 * ordinary task and the real answer serializer. History that the route's
 * budget already admitted reaches the model whole: every question and answer
 * of the admitted turns, and the omission flag only when the user also sees
 * the omission notice. Synthetic turns and a stub Apple model only.
 */
const notice = t('ragConversation.conversation.priorDialogueOmitted');
const marker = (n: number) => `qa-answer-${n}!`;
const covered = 'Synthetic covered summary.';

function ordinaryConversation(target: Awaited<ReturnType<typeof longSession>>) {
  const model = onDeviceModel();
  const answers: LanguageModelRequest[] = [];
  model.generate.mockImplementation(async (request: LanguageModelRequest) => {
    const summary = JSON.stringify(request.messages).includes(
      'You condense the earlier',
    );
    if (!summary) answers.push(request);
    return providerSuccess({
      text: summary
        ? covered
        : JSON.stringify({
            type: 'result',
            value: {
              answerKind: 'conversation',
              answer: '천만에요!',
              a2uiFrames: [],
            },
            citations: [],
          }),
      finishReason: 'complete',
      toolCalls: [],
    });
  });
  const authorize = jest.fn(async () => 'authorized' as const);
  const services = createAiFeatureServices(
    { authorize },
    {
      selectedAi: {
        selectionStore: selectionStore({
          providerId: APPLE_PROVIDER_ID,
          modelId,
        }),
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
    authorize,
    async send() {
      const outcome = await services.sendRagMessage(
        '고마워요.',
        [],
        new AbortController().signal,
        {
          inputOrigin: 'composer',
          suppressContextualOpening: true,
          retentionSession: target.session,
        },
        { intent: 'conversation', entryKey: 'ordinary' },
      );
      const wire = JSON.stringify(answers.at(-1)?.messages ?? []);
      const numbers = Array.from({ length: 20 }, (_, i) => i + 1);
      return {
        outcome,
        answers: numbers.filter(n => wire.includes(marker(n))),
        questions: numbers.filter(n => wire.includes(`${question(n)}\\"`)),
        summary: wire.includes(covered),
        flag: wire.includes('priorDialogueOmitted\\":true'),
        notice: outcome.status === 'answer' && outcome.answer.includes(notice),
      };
    },
  };
}

const span = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

test.each([
  ['four long Hangul turns inside the budget', 4, 143],
  ['eight Hangul turns inside the budget', 8, 61],
])(
  '%s reach the model whole, with no omission flag or notice',
  async (_name, count, chars) => {
    await withPromptCheckpointFile(async path => {
      const first = await longSession(
        path,
        count,
        n => marker(n) + '한'.repeat(chars),
      );
      try {
        const live = ordinaryConversation(first);
        const sent = await live.send();
        expect(sent.outcome.status).toBe('answer');
        expect(live.authorize).not.toHaveBeenCalled();
        expect(sent.answers).toEqual(span(1, count));
        expect(sent.questions).toEqual(span(1, count));
        expect(sent.flag).toBe(false);
        expect(sent.notice).toBe(false);
      } finally {
        first.fixture.close();
      }
    });
  },
);

test('after compaction the summary and all of the latest four answers reach the model', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 20, n => marker(n) + '한'.repeat(96));
    try {
      const live = ordinaryConversation(first);
      let sent = await live.send();
      // While catching up, the flag and the user notice agree on every send.
      for (let n = 0; n < 8 && !sent.summary; n++) {
        expect(sent.notice).toBe(sent.flag);
        sent = await live.send();
      }
      expect(sent.summary).toBe(true);
      expect(sent.answers).toEqual(span(17, 20));
      expect(sent.questions).toEqual(span(17, 20));
      expect(sent.flag).toBe(false);
      expect(sent.notice).toBe(false);
    } finally {
      first.fixture.close();
    }
  });
});
