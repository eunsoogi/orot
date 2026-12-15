import { createChatGPTSelectionOptions } from '../../../providers/selection/options';
import { runVisitQuestionWorkflow } from '../workflow';
import {
  makeProvider,
  makeStreamingProvider,
  preparedContext,
  selectedOption,
  successfulOutputs,
} from '../testing/workflowFixtures';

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
        contextWindowTokens: 8192,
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

test.each(['initial', 'continuation', 'fits', 'smaller cap'] as const)(
  'the stock ChatGPT plan Visit route has the 8k envelope (%s)',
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
          : stage === 'smaller cap'
            ? '합성'.repeat(700)
            : '합성 진료 질문을 준비해 주세요.',
      selection: { providerId: stock.provider.id, modelId: stock.modelId },
      providerOptions: [option],
      recipient: 'Synthetic recipient',
      confirmConsent,
    });
    if (stage === 'fits') {
      expect(result.status).toBe('ready');
      if (result.status !== 'ready') throw new Error(result.status);
      expect(result.questions).toHaveLength(3);
      expect(result.questions[0]?.citations[0]?.sourceId).toBe(
        prepared.supplementalEvidence.sourceId,
      );
      expect(substitute.requests).toHaveLength(2);
    } else {
      expect(result.status).toBe('budget_exceeded');
      const expected = stage === 'continuation' ? 1 : 0;
      expect(search).toHaveBeenCalledTimes(expected);
      expect(confirmConsent).toHaveBeenCalledTimes(expected);
      expect(substitute.requests).toHaveLength(expected);
    }
  },
);
