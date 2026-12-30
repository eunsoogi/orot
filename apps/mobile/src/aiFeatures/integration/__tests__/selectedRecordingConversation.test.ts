import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { conversationA2UICatalog } from '../../../ragConversation/conversationA2UI';
import { ragConversationTask } from '../../../ragConversation/task';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { createRagConversationService } from '../ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { apple } from '../testSupport/featureServiceFixtures';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import {
  chosen,
  withRecordings,
} from '../testSupport/selectedRecordingSqliteFixture';

const mockProtection = jest.fn(async () => true);
jest.mock('../../../ragConversation/conversationExecutionNative', () =>
  require('../../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => mockProtection,
  ),
);

it.each([
  'generic-fallback',
  'silent-lock',
  'stop',
  'deleted',
  'account-changed',
] as const)('fails closed for %s in the actual selected-turn graph', mode =>
  withRecordings(async data => {
    mockProtection.mockReset().mockResolvedValue(true);
    const fake = publicEvidenceFixture();
    const controller = new AbortController();
    let current = true;
    let account = true;
    if (mode !== 'generic-fallback')
      fake.authorize
        .mockResolvedValueOnce('authorized')
        .mockImplementationOnce(async () => {
          if (mode === 'silent-lock') mockProtection.mockResolvedValue(false);
          if (mode === 'stop') controller.abort();
          if (mode === 'deleted') current = false;
          if (mode === 'account-changed') account = false;
          return 'authorized';
        });
    const journal = jest.fn(async () => {
      throw new Error('unapproved history/checkpoint read');
    });
    const read = jest.spyOn(data, 'readCandidates');
    const outer = jest.fn();
    let n = 0;
    const generate = jest.fn(async (_r: LanguageModelRequest) => {
      n += 1;
      // Refused the other records, the model ends the turn without an answer.
      if (n > 2)
        return providerSuccess({
          text: '',
          toolCalls: [],
          finishReason: 'complete' as const,
        });
      return providerSuccess({
        text: '',
        toolCalls: [
          {
            id: String(n),
            name:
              n === 1
                ? 'local-saved-recording-transcript'
                : 'local-personal-records',
            arguments: { query: 'synthetic transcript' },
          },
        ],
        finishReason: 'tool_calls' as const,
      });
    });
    const ragRunner = jest.fn(runRagConversationTurn);
    const send = createRagConversationService({
      consent: {
        ...fake.consent,
        isAuthorizationCurrent: () => true,
        subscribeAuthorizationInvalidation: () => () => {},
      },
      queryConsent: { authorize: async () => 'authorized' },
      externalEvidence: { search: outer },
      loadLocalData: async () => ({
        ...data,
        openConversationArtifactStorage: journal,
      }),
      selectedAi: async () => ({
        ...fake.selected,
        option: apple,
        provider: {
          ...fake.selected.provider,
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
      ragRunner,
    });
    await send('What did the chosen recording say?', [], controller.signal, {
      retentionSession: { id: 'synthetic-session', version: 0 },
      expectedConversationModel: {
        providerId: fake.selected.provider.id,
        modelId: fake.selected.modelId,
        isCurrent: () => account,
        isDurablyCurrent: async () => account,
      },
      retainedHistory: [
        { id: 'old-turn', question: 'SYNTHETIC_UNRELATED_HISTORY' },
      ],
      selectedRecordingTranscript: {
        sourceId: chosen,
        signal: new AbortController().signal,
        isCurrent: () => current,
      },
    });
    // Once when the question starts, and once for the tool.
    expect(read).toHaveBeenCalledTimes(mode === 'generic-fallback' ? 2 : 1);
    expect(read.mock.calls[0]?.[2]).toMatchObject({
      selection: 'saved_recording_transcript',
      sourceIds: [chosen],
    });
    if (mode === 'generic-fallback') {
      expect(generate.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(JSON.stringify(generate.mock.calls[2]![0])).toContain(
        'outside_consent',
      );
    } else expect(generate).toHaveBeenCalledTimes(1);
    expect(journal).not.toHaveBeenCalled();
    expect(outer).not.toHaveBeenCalled();
    expect(fake.search).not.toHaveBeenCalled();
    expect(fake.authorize.mock.calls[0]?.[0]?.recipient).toBe(
      fake.selected.recipient,
    );
    const [options] = ragRunner.mock.calls[0]!;
    expect(options.continuation).toBeUndefined();
    expect(options.previousMessages).toEqual([]);
    expect(options.suppressA2UIPresentation).toBe(true);
    // The window that the model declares sets how long the answer may be.
    expect(options.contextWindowTokens).toBe(4096);
    expect(options.workflow.tools.map(tool => tool.id)).toEqual([
      'local-saved-recording-transcript',
    ]);
    // The other shared tools are listed, but none can read, save or search.
    expect(options.workflow.declaredResultTools).toHaveLength(18);
    expect(options.workflow.declaredResultTools).toContainEqual(
      expect.objectContaining({
        id: 'local-personal-records',
        result: { status: 'outside_consent' },
      }),
    );
    expect(JSON.stringify(generate.mock.calls)).not.toMatch(
      /foreign|SYNTHETIC_UNRELATED_HISTORY|selected revision|a2ui|suppressA2UIPresentation/,
    );
  }, mode === 'generic-fallback'),
);

it('does not advertise or admit optional A2UI for the app-owned explicit recording route', () => {
  const answer = 'Synthetic reply';
  const input = {
    request: 'Synthetic question',
    context: { history: [], suppressA2UIPresentation: true },
    evidence: { items: [], coverage: [], conflicts: [] },
  };
  const a2ui = JSON.stringify({
    version: '1.0',
    createSurface: {
      surfaceId: 'orot:response:draft',
      catalogId: conversationA2UICatalog,
      components: [{ id: 'root', component: 'Text', text: answer }],
    },
  });
  expect(
    ragConversationTask.createResultSchema?.(input).properties,
  ).not.toHaveProperty('a2ui');
  expect(
    ragConversationTask.validateResult(
      { answerKind: 'conversation', answer, a2ui },
      input,
    ),
  ).toEqual({ status: 'valid', value: { answerKind: 'conversation', answer } });
});
