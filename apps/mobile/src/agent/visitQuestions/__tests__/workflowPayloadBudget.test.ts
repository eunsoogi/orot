import { fitsAnalysisContext } from '@orot/agent-runtime';
import { parseHealthContextToolInput } from '../../../conversationTools/healthContextToolInput';
import { healthContextToolDefinition } from '../../../conversationTools/healthContextToolDefinition';
import { createChatGPTSelectionOptions } from '../../../providers/selection/options';
import { runVisitQuestionWorkflow } from '../workflow';
import {
  makeProvider,
  makeStreamingProvider,
  preparedContext,
  selectedOption,
  successfulOutputs,
} from '../testSupport/workflowFixtures';

test.each([
  [true, true, 'budget_exceeded'],
  [true, false, 'budget_exceeded'],
  [false, true, 'ready'],
  [false, false, 'consent_required'],
] as const)(
  'Visit analysis checks context before consent: oversized=%s allowed=%s',
  async (oversized, allowed, status) => {
    const prepared = preparedContext();
    const { provider, requests } = makeProvider(
      successfulOutputs(
        prepared.initialEvidence,
        prepared.supplementalEvidence,
      ),
    );
    const { selection, option } = selectedOption({
      ...provider,
      capabilities: {
        ...provider.capabilities,
        requestControls: ['maxOutputTokens'],
        contextWindowTokens: 16_384,
      },
    });
    const confirmConsent = jest.fn(async () => allowed);
    const result = await runVisitQuestionWorkflow({
      prepared,
      request: oversized
        ? '합성'.repeat(12_000)
        : '합성 진료 질문을 준비해 주세요.',
      selection,
      providerOptions: [option],
      recipient: 'Synthetic selected account',
      confirmConsent,
    });
    expect(result.status).toBe(status);
    if (oversized) expect(confirmConsent).not.toHaveBeenCalled();
    else expect(confirmConsent).toHaveBeenCalled();
    if (result.status === 'ready') {
      expect(result.questions).toHaveLength(3);
      expect(requests.at(-1)?.maxOutputTokens).toBe(1024);
      expect(requests.length).toBeGreaterThan(0);
    } else expect(requests).toEqual([]);
  },
);

test.each(['initial', 'continuation', 'smaller cap'] as const)(
  'the ChatGPT Plan Visit route uses declared bounds without an artificial cap (%s)',
  async stage => {
    const prepared = preparedContext();
    const search = prepared.searchEvidence;
    const stock = createChatGPTSelectionOptions('synthetic-client', [
      { slug: 'synthetic-model', displayName: 'Synthetic model' },
    ])[0]!;
    expect(stock.contextWindowTokens).toBeUndefined();
    expect(stock.provider.capabilities.contextWindowTokens).toBeUndefined();
    const substitute = makeStreamingProvider(
      successfulOutputs(
        prepared.initialEvidence,
        prepared.supplementalEvidence,
      ),
    );
    const option = {
      ...stock,
      provider: {
        ...stock.provider,
        ...(stage === 'smaller cap'
          ? {
              capabilities: {
                ...stock.provider.capabilities,
                contextWindowTokens: 2048,
              },
            }
          : {}),
        generate: substitute.provider.generate,
        stream: substitute.provider.stream,
      },
    };
    const confirmConsent = jest.fn(async () => true);
    const result = await runVisitQuestionWorkflow({
      prepared: {
        ...prepared,
        searchEvidence: async (...args) => {
          const value = await search(...args);
          if (stage !== 'continuation') return value;
          return {
            ...value,
            batch: {
              ...value.batch,
              items: value.batch.items.map(item => ({
                ...item,
                content: '합성 검사 '.repeat(4000),
              })),
            },
          };
        },
      },
      request:
        stage === 'initial'
          ? '합성'.repeat(12000)
          : '합성 진료 질문을 준비해 주세요.',
      selection: { providerId: stock.provider.id, modelId: stock.modelId },
      providerOptions: [option],
      recipient: 'Synthetic recipient',
      confirmConsent,
    });
    if (stage === 'smaller cap') {
      expect(result.status).toBe('budget_exceeded');
      expect(search).not.toHaveBeenCalled();
      expect(confirmConsent).not.toHaveBeenCalled();
      expect(substitute.requests).toHaveLength(0);
      return;
    }
    expect(result.status).toBe('ready');
    expect(search).toHaveBeenCalledTimes(1);
    expect(confirmConsent).toHaveBeenCalledTimes(2);
    expect(substitute.requests).toHaveLength(2);
    expect(
      fitsAnalysisContext(
        substitute.requests[stage === 'initial' ? 0 : 1]!,
        8192,
      ),
    ).toBe(false);
  },
);

test.each([
  [
    '한국어 진료 준비',
    '합성 관찰 메모에는 활동 시간과 불편이 있었던 때를 적었어요.',
    '지난 진료 메모에 다음 단계와 관찰 방법을 묻기로 했어요.',
  ],
  [
    'Prepare for the next visit',
    'The synthetic activity note records the timing and duration of a recent concern.',
    'The reviewed visit note asks to discuss practical monitoring steps.',
  ],
] as const)(
  'ordinary Visit keeps one authorized continuation in the shared 8k envelope beside the tool list (%s)',
  async (request, observation, note) => {
    const prepared = preparedContext();
    const ordinary = {
      ...prepared.initialEvidence,
      content: observation,
      evidenceId: 'synthetic-other-span',
    };
    const saved = {
      ...ordinary,
      sourceKind: 'reviewed_memory' as const,
      content: note,
      sourceId: 'synthetic-note-source',
      evidenceId: 'synthetic-note-span',
    };
    const batch = {
      ...prepared.evidence.batch,
      items: [prepared.initialEvidence, ordinary, saved],
      coverage: [
        ...prepared.evidence.batch.coverage.map(entry => ({
          ...entry,
          returnedCount: 2,
        })),
        {
          sourceKind: 'reviewed_memory' as const,
          searchedSourceIds: [saved.sourceId],
          gaps: [],
          truncated: false,
          resultLimit: 5,
          returnedCount: 1,
        },
      ],
    };
    const substitute = makeStreamingProvider(
      successfulOutputs(
        prepared.initialEvidence,
        prepared.supplementalEvidence,
        batch,
      ),
    );
    const stock = createChatGPTSelectionOptions('synthetic-client', [
      { slug: 'synthetic-model', displayName: 'Synthetic model' },
    ])[0]!;
    const confirmConsent = jest.fn(async () => true);
    const result = await runVisitQuestionWorkflow({
      prepared: {
        ...prepared,
        evidence: { ...prepared.evidence, batch },
        healthContextTool: {
          ...healthContextToolDefinition('visit'),
          parseInput: value => parseHealthContextToolInput(value, false),
          async search() {
            throw new Error('Only the selected search may run.');
          },
        },
      },
      request,
      selection: { providerId: stock.provider.id, modelId: stock.modelId },
      providerOptions: [
        {
          ...stock,
          provider: {
            ...stock.provider,
            generate: substitute.provider.generate,
            stream: substitute.provider.stream,
          },
        },
      ],
      recipient: 'Synthetic recipient',
      confirmConsent,
    });
    expect(result.status).toBe('ready');
    if (result.status !== 'ready') throw new Error(result.status);
    expect(result.questions).toHaveLength(3);
    expect(result.questions[0]?.citations[0]?.sourceId).toBe(
      prepared.supplementalEvidence.sourceId,
    );
    expect(prepared.searchEvidence).toHaveBeenCalledTimes(1);
    expect(substitute.requests).toHaveLength(2);
    expect(confirmConsent).toHaveBeenCalledTimes(2);
    for (const wire of substitute.requests) {
      const { messages } = wire;
      expect(fitsAnalysisContext({ messages }, 8192)).toBe(true);
      expect(fitsAnalysisContext(wire, 2048)).toBe(false);
      const content = JSON.stringify(wire);
      expect(content).toContain(observation);
      expect(content).toContain(note);
      expect(content).not.toContain(saved.sourceId);
    }
  },
);
