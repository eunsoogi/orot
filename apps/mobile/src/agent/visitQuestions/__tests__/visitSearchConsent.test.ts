import { conversationToolIds } from '../../../conversationTools/conversationToolDeclarations';
import * as contextLoader from '../../../aiFeatures/integration/visitQuestionsContextLoader';
import { defaultVisitQuestionRouteOperations } from '../../../aiFeatures/integration/visitQuestionsRouteOperations';
import { runVisitQuestionWorkflow } from '../workflow';
import {
  makeProvider,
  preparedContext,
  selectedOption,
} from '../testSupport/workflowFixtures';

test.each([conversationToolIds.web, conversationToolIds.literature])(
  'AC5: rejects %s call without sending anything when Visit lacks search consent',
  async searchToolId => {
    const prepared = preparedContext();
    const searchPublicWeb = jest.fn(async () => {
      throw new Error('Must not dispatch search');
    });
    const base = makeProvider([
      JSON.stringify({
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            id: 'bad-search',
            name: searchToolId,
            arguments: { query: '수면' },
          },
        ],
      }),
    ]);
    const provider = { ...base.provider, searchPublicWeb };
    const { selection, option } = selectedOption(
      provider,
      'selected-context-remote',
    );
    const result = await runVisitQuestionWorkflow({
      prepared,
      selection,
      providerOptions: [option],
      recipient: 'synthetic-recipient',
      confirmConsent: async () => true,
    });
    expect(result.status).toBe('rejected_output');
    expect(base.requests).toHaveLength(1);
    expect(searchPublicWeb).not.toHaveBeenCalled();
  },
);

test.each([false, true])(
  'AC5: route preflight respects consent (authorized=%s) without offering search tools to model',
  async authorized => {
    const prepared = preparedContext();
    const searchPublicWeb = jest.fn(async () => ({
      ok: true as const,
      value: {
        text: 'Synthetic public overview.',
        citations: [],
        callCount: 1,
      },
    }));
    const base = makeProvider([
      '{"type":"result","value":{"status":"needs_clarification","message":"어떤 내용을 준비할까요?"},"citations":[]}',
    ]);
    const provider = { ...base.provider, searchPublicWeb };
    const { selection, option } = selectedOption(
      provider,
      'selected-context-remote',
    );
    const loader = jest
      .spyOn(contextLoader, 'loadVisitQuestionsContext')
      .mockResolvedValue({
        prepareUpcomingVisitQuestionContext: async () => prepared,
      } as never);
    try {
      const outcome = await defaultVisitQuestionRouteOperations.generate({
        appointment: prepared.appointment,
        selectedAi: {
          status: 'ready',
          selection,
          option,
          provider,
          modelId: selection.modelId,
          recipient: 'synthetic-account',
          remoteProcessing: true,
        },
        confirmConsent: async () => authorized,
        signal: new AbortController().signal,
      });
      if (!authorized) {
        expect(outcome.status).toBe('consent_required');
        expect(searchPublicWeb).not.toHaveBeenCalled();
        expect(base.requests).toHaveLength(0);
        return;
      }
      expect(searchPublicWeb).toHaveBeenCalledTimes(1);
      const offered = base.requests[0]!.tools!.map(tool => tool.name);
      expect(offered).not.toContain(conversationToolIds.web);
      expect(offered).not.toContain(conversationToolIds.literature);
    } finally {
      loader.mockRestore();
    }
  },
);
