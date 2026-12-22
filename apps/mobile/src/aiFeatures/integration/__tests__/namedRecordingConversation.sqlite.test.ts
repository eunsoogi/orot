import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { runRagConversationTurn } from '../../../ragConversation/service';
import {
  chosen,
  chosenTime,
  removeRecording,
  transcripts,
  withSavedRecordings,
} from '../../../conversationTools/testSupport/savedRecordingFixture';
import type { SqlDatabase } from '@orot/storage';
import type { AiFeatureLocalData } from '../localData';
import { createRagConversationService } from '../ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';

// Every citation is checked against the deletion records of the same database.
let mockDatabase: SqlDatabase | undefined;
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').ownedRecordDatabaseMock(
    () => mockDatabase,
  ),
);
jest.mock('../../../ragConversation/conversationExecutionNative', () =>
  require('../../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => async () => true,
  ),
);

const name = 'local-saved-recording-transcript';
type Step =
  | { readonly call: Record<string, string> }
  | { readonly answer: string; readonly kind: string; cite?: true };

/** The shipped text Conversation with a synthetic model that follows a script
 * and a consent store the test controls. Nothing leaves the process. */
function conversation(data: AiFeatureLocalData, consented = true) {
  const fake = publicEvidenceFixture();
  let script: Step[] = [];
  const generate = jest.fn(async (request: LanguageModelRequest) => {
    const step = script.shift();
    if (!step) throw new Error('The synthetic model has no further step');
    if ('call' in step)
      return providerSuccess({
        text: '',
        toolCalls: [
          {
            id: `call-${script.length}`,
            name,
            arguments: { query: 'synthetic transcript', ...step.call },
          },
        ],
        finishReason: 'tool_calls' as const,
      });
    const cited = JSON.stringify(request.messages).match(/\be\d+\b/u)?.[0];
    return providerSuccess({
      text: JSON.stringify({
        type: 'result',
        value: { answerKind: step.kind, answer: step.answer },
        citations: step.cite && cited ? [cited] : [],
      }),
      toolCalls: [],
      finishReason: 'complete' as const,
    });
  });
  const send = createRagConversationService({
    consent: {
      authorize: async () => (consented ? 'authorized' : 'renewal_required'),
      isAuthorizationCurrent: () => consented,
      subscribeAuthorizationInvalidation: () => () => {},
    },
    queryConsent: { authorize: async () => 'denied' },
    externalEvidence: { search: jest.fn() },
    loadLocalData: async () => ({
      ...data,
      loadMemoryRecords: async () => [],
    }),
    selectedAi: async () => ({
      ...fake.selected,
      provider: {
        ...fake.selected.provider,
        searchPublicWeb: undefined,
        generate,
        capabilities: {
          ...fake.selected.provider.capabilities,
          toolCalling: true,
          streaming: false,
          structuredOutput: false,
        },
      },
    }),
    registry: new LocalEvidenceReferenceRegistry(),
    ragRunner: runRagConversationTurn,
  });
  return {
    generate,
    say(question: string, steps: Step[]) {
      script = steps;
      return send(question, [], undefined, { inputOrigin: 'composer' });
    },
    sent: () => JSON.stringify(generate.mock.calls),
  };
}

const question =
  '어느 녹음을 말하나요? 12월 21일 09:05과 12월 14일 16:30이 있어요.';

it('asks which recording when two match, then reads the one the user answers with', () =>
  withSavedRecordings(
    async (data, database) => {
      mockDatabase = database;
      const read = jest.spyOn(data, 'readCandidates');
      const chat = conversation(data);
      const answer = { title: '무릎 재활 상담', recordedAt: chosenTime };
      const asked = await chat.say('무릎 재활 상담 녹음에서 뭐라고 했어?', [
        { call: { title: '무릎 재활 상담' } },
        // A model that tries to pick one itself gets the same candidates.
        { call: answer },
        { answer: question, kind: 'conversation' },
      ]);
      // The app adds its own note, because this model has no web search.
      expect(asked).toMatchObject({
        status: 'answer',
        answer: expect.stringContaining(question),
      });
      expect(chat.sent()).toContain('saved_recording_candidate');
      expect(chat.sent()).not.toContain('Synthetic transcript');
      expect(read).not.toHaveBeenCalled();
      await chat.say('12월 21일 거요', [
        { call: answer },
        { answer: '합성 전사 내용이에요.', kind: 'grounded', cite: true },
      ]);
      expect(read).toHaveBeenCalledTimes(1);
      expect(chat.sent()).toContain(transcripts[chosen]);
      expect(chat.sent()).not.toContain('Synthetic transcript foreign');
    },
    { otherTitle: '무릎 재활 상담' },
  ));

it('answers from the one recording the user names, with its source', () =>
  withSavedRecordings(async (data, database) => {
    mockDatabase = database;
    const chat = conversation(data);
    const result = await chat.say('무릎 재활 상담 녹음에서 뭐라고 했어?', [
      { call: { title: '무릎 재활 상담' } },
      { answer: '합성 전사 내용이에요.', kind: 'grounded', cite: true },
    ]);
    expect(chat.sent()).toContain(transcripts[chosen]);
    expect(result).toMatchObject({
      status: 'answer',
      citations: [{ sourceKind: 'personal_record' }],
    });
  }));

it('tells the model that a deleted recording is unavailable', () =>
  withSavedRecordings(async (data, database) => {
    await removeRecording(database, chosen);
    const chat = conversation(data);
    const missing = '그 녹음은 찾을 수 없어요. 다른 제목이나 날짜가 있나요?';
    const result = await chat.say('무릎 재활 상담 녹음에서 뭐라고 했어?', [
      { call: { title: '무릎 재활 상담' } },
      { answer: missing, kind: 'conversation' },
    ]);
    expect(chat.sent()).toContain('saved_recording_not_found');
    expect(chat.sent()).toContain('unavailable');
    // The app also says by itself which kind of source it could not read.
    expect(result).toMatchObject({
      status: 'answer',
      answer: expect.stringContaining(missing),
    });
  }));

it('reads and sends nothing without the recipient consent', () =>
  withSavedRecordings(async data => {
    const find = jest.spyOn(data, 'findSavedRecordings' as never);
    const chat = conversation(data, false);
    const result = await chat.say('무릎 재활 상담 녹음에서 뭐라고 했어?', [
      { call: { title: '무릎 재활 상담' } },
    ]);
    expect(result.status).toBe('failure');
    expect(find).not.toHaveBeenCalled();
    expect(chat.generate).not.toHaveBeenCalled();
  }));
