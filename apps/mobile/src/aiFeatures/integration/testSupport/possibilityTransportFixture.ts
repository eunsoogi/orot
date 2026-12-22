import { providerSuccess } from '@orot/model-runtime';
import { chatGPTPlanNativeBridge } from '../../../providers/openai';
import { nativeChatGPTSelectionServices } from '../../../providers/selection/chatGPTServices';
import { requireSelectedAi, resolveSelectedAiProvider } from '../provider';
import { FakeBridge } from '../../../../../../packages/provider-openai/__tests__/providerTestSupport';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';

/** Script native packets while keeping selected-model resolution and adapter mapping real. */
export async function possibilityTransportFixture(
  mode: string,
  modelId: string,
) {
  const toolMode = mode.startsWith('revised-tool-');
  const evidenceCounts: number[] = [];
  const bridge = new FakeBridge(async (id, target) => {
    target.emit({
      requestId: id,
      type: 'response_started',
      responseId: `response-${id}`,
    });
    const call = target.started.length;
    if (
      (call === 3 && mode === 'transport-final') ||
      (call === 4 && mode === 'revised-tool-transport')
    ) {
      if (toolMode)
        target.emit({
          requestId: id,
          type: 'text_delta',
          text: '아직 끝나지 않은 미리보기',
        });
      target.emit({
        requestId: id,
        type: 'failed',
        error: { kind: 'transport', message: 'synthetic closed transport' },
      });
      return;
    }
    if (call === 3 && mode === 'native-malformed-final') {
      target.emit({
        requestId: id,
        type: 'failed',
        error: {
          kind: 'malformed_response',
          message: 'synthetic native parser rejected',
        },
      });
      return;
    }
    if (toolMode && call === 3) {
      const toolCall = {
        id: 'local-read',
        name: 'local-reviewed-memory',
        arguments: JSON.stringify({ query: '합성 기억' }),
      };
      target.emit({ requestId: id, type: 'tool_call', toolCall });
      if (mode === 'revised-tool-unfinished-call') {
        // The native decoder streams the call before its terminal status rejects it.
        target.emit({
          requestId: id,
          type: 'failed',
          error: { kind: 'malformed_response' },
        });
        return;
      }
      target.emit({
        requestId: id,
        type: 'completed',
        text: '',
        toolCalls: [toolCall],
      });
      return;
    }
    let text = call === 1 ? '요청하신 내용을 살펴볼게요.' : 'ALLOW';
    if (call > 2) {
      const evidence = target.started
        .at(-1)!
        .request.messages.flatMap(message => {
          if (!('role' in message) || message.role !== 'user') return [];
          try {
            const value = JSON.parse(message.content);
            return Array.isArray(value.evidence) ? value.evidence : [];
          } catch {
            return [];
          }
        });
      evidenceCounts.push(evidence.length);
      text = JSON.stringify({
        type: 'result',
        value: {
          answerKind: mode === 'denied' ? 'conversation' : 'grounded',
          answer:
            mode === 'denied'
              ? '어떤 점이 궁금하신지 알려주시겠어요?'
              : toolMode
                ? mode === 'revised-tool-invalid-schema'
                  ? { observations: '불완전한 합성 결과' }
                  : {
                      ...answer,
                      observations: '최종 합성 기억 관찰입니다.',
                    }
                : '합성 공개 자료는 추가 확인이 필요하다고 설명해요. 개인의 진단은 정할 수 없어요.',
        },
        citations:
          mode === 'invalid-citation'
            ? ['unknown']
            : evidence.map(item => item.evidenceId),
      });
    }
    const preview =
      (mode === 'revised-final' && call === 3) || (toolMode && call >= 4)
        ? '아직 끝나지 않은 미리보기'
        : text;
    target.emit({ requestId: id, type: 'text_delta', text: preview });
    target.emit({ requestId: id, type: 'completed', text });
  });
  const search = jest.fn(async (id: string) => {
    bridge.emit({
      requestId: id,
      type: 'response_started',
      responseId: 'web-response',
    });
    const text = 'Synthetic public source: further assessment is needed.';
    bridge.emit({ requestId: id, type: 'text_delta', text });
    bridge.emit({
      requestId: id,
      type: 'completed',
      text,
      webSearch: {
        callCount: 1,
        citations: [
          {
            title: 'Synthetic public source',
            url: 'https://example.org/source',
          },
        ],
      },
    });
  });
  // Resolve the saved choice from a two-model catalog before exercising the
  // production provider adapter; only the native transport is synthetic.
  jest
    .spyOn(chatGPTPlanNativeBridge, 'subscribe')
    .mockImplementation(listener => bridge.subscribe(listener));
  jest
    .spyOn(chatGPTPlanNativeBridge, 'startResponse')
    .mockImplementation((id, account, request) => {
      expect(account).toBe('synthetic-account');
      return bridge.startResponse(id, account, request);
    });
  jest
    .spyOn(chatGPTPlanNativeBridge, 'startPublicWebSearch')
    .mockImplementation((id, account, request) => {
      expect(account).toBe('synthetic-account');
      expect(request.model).toBe(modelId);
      return search(id);
    });
  const account = {
    issuedClientID: 'synthetic-account',
    requiresSignIn: false,
    hasDirectPlanAccess: true,
  };
  const selected = requireSelectedAi(
    await resolveSelectedAiProvider({
      selectionStore: {
        load: async () => ({
          providerId: `chatgpt-plan:synthetic-account:${modelId}`,
          modelId,
        }),
        save: async () => {},
        clear: async () => {},
      },
      chatGPTServices: {
        ...nativeChatGPTSelectionServices,
        listAccounts: async () => [account],
        listModels: async () =>
          providerSuccess(
            ['synthetic-model-a', 'synthetic-model-b'].map(slug => ({
              id: slug,
              slug,
              displayName: slug,
            })),
          ),
      },
    }),
  );
  return { selected, bridge, search, evidenceCounts, toolMode };
}
