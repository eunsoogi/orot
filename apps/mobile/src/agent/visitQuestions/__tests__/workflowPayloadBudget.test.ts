import { runVisitQuestionWorkflow } from '../workflow';
import {
  makeProvider,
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
