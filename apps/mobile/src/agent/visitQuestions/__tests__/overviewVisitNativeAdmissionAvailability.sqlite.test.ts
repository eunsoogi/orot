import {
  nativeContextTokenCounter,
  type ContextTokenPiece,
  type NativeContextTokenSource,
} from '@orot/model-runtime';
import {
  canonicalVisitRequest,
  complete,
  passiveTools,
  scriptedProvider,
  withProtectedVisit,
} from '../testSupport/overviewCanonicalVisitFixture';
import { runVisitQuestionWorkflow } from '../workflow';

const question = {
  kind: 'confirmed_fact',
  questionText: '진료 때 수면 기록 중 어떤 부분을 보여 드리면 도움이 될까요?',
  rationale: '기록을 진료에 어떻게 활용할지 알아볼 수 있어요.',
  priority: 'routine',
  evidenceIds: ['evidence-1'],
};

test.each([
  ['initial', 'at-limit', 'ready', 1],
  ['initial', 'over-limit', 'budget_exceeded', 0],
  ['initial', 'unknown', 'unavailable', 0],
  ['initial', 'cancelled', 'cancelled', 0],
  ['initial', 'sdk-unknown', 'ready', 1],
  ['initial', 'retired-sdk-unknown', 'unavailable', 0],
  ['initial', 'sdk-cancelled', 'cancelled', 1],
  ['correction', 'at-limit', 'ready', 2],
  ['correction', 'over-limit', 'budget_exceeded', 1],
  ['correction', 'unknown', 'unavailable', 1],
] as const)(
  'distinguishes measured overage and unavailable native admission (%s/%s)',
  async (phase, admission, expected, expectedWrites) =>
    withProtectedVisit(async fixture => {
      const controller = new AbortController();
      let counts = 0;
      const sdk = admission.startsWith('sdk-');
      const unavailableCount =
        admission === 'unknown' || admission.endsWith('unknown');
      const cancelledCount =
        admission === 'cancelled' || admission === 'sdk-cancelled';
      const transport = scriptedProvider((_request, index) => {
        if (admission === 'sdk-cancelled') controller.abort();
        const item =
          phase === 'correction' && index === 0
            ? {
                ...question,
                questionText: '수면 시간이 999시간이었는데 어떻게 설명할까요?',
              }
            : question;
        return complete({
          type: 'result',
          value: { status: 'suggestions', questions: [item] },
          citations: ['evidence-1'],
        });
      });
      const original = transport.options[0]!;
      const fallbackMeter = nativeContextTokenCounter(original.provider);
      if (!fallbackMeter) throw new Error('Missing synthetic native meter.');
      const provider: NativeContextTokenSource = {
        ...original.provider,
        contextTokenCounter: {
          requestPieces: fallbackMeter.requestPieces,
          async countPieces(pieces: readonly ContextTokenPiece[]) {
            counts++;
            const firstWritingAttempt =
              phase === 'correction' && transport.requests.length === 0;
            if (!firstWritingAttempt && cancelledCount) controller.abort();
            if (!firstWritingAttempt && (unavailableCount || cancelledCount))
              throw new Error('Synthetic token meter unavailable.');
            const contextInput = firstWritingAttempt
              ? 1000
              : admission === 'over-limit'
                ? 6913
                : 6912;
            return pieces.map(piece =>
              piece.kind === 'prompt' ? contextInput : 0,
            );
          },
        },
      };
      const confirmConsent = jest.fn(async () => false);
      const result = await runVisitQuestionWorkflow({
        prepared: fixture.prepared,
        selection: transport.selection,
        providerOptions: [{ ...original, provider }],
        ...(sdk || admission === 'retired-sdk-unknown'
          ? {
              nativeReportContext: {
                route: 'on-device' as const,
                providerId: transport.selection.providerId,
                modelId: transport.selection.modelId,
                // A replaced capability tuple cannot inherit the live owner’s SDK admission.
                capabilities:
                  admission === 'retired-sdk-unknown'
                    ? { ...provider.capabilities }
                    : provider.capabilities,
              },
            }
          : {}),
        generatedTools: passiveTools(),
        request: canonicalVisitRequest,
        directOverview: true,
        confirmConsent,
        signal: controller.signal,
      });
      expect(result.status).toBe(expected);
      expect(transport.requests).toHaveLength(expectedWrites);
      for (const request of transport.requests) {
        expect(request.tools ?? []).toEqual([]);
        if (sdk) expect(request.maxOutputTokens).toBeUndefined();
        else expect(request.maxOutputTokens ?? 1024).toBe(1024);
      }
      expect(counts).toBe(sdk ? 0 : phase === 'correction' ? 2 : 1);
      expect(confirmConsent).not.toHaveBeenCalled();
      if (expected === 'unavailable')
        expect(result).toMatchObject({
          status: 'unavailable',
          providerErrorCode: 'provider_unavailable',
        });
      if (expected === 'ready' && result.status === 'ready')
        expect(result.questions[0]?.citations).toHaveLength(1);
    }),
);
