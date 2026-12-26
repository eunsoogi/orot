import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/ownedMemoryDatabase';
import '../../../../test-support/mocks/safeArea';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { JsonValue, LanguageModelResponse } from '@orot/model-runtime';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import { appleContextTokenCounter } from '../../../providers/apple/contextTokenCounter';
import { appleFoundationModelsNativeBridge } from '../../../providers/apple/nativeBridge';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { mountPossibilityFollowUpFeature } from '../testSupport/possibilityFollowUpRoutingFixture';
import { stockConversationTemplateTransport } from '../testSupport/stockConversationTemplateTransport';

registerOverviewNativeSceneFixture();

const symptom = '〈증상 기록〉';
const sleep = '〈수면 기록〉';
const unoffered = '〈합성 미등록 기록〉';
const observation = '합성 증상 기록이 있어요.';
const result = (supportingEvidenceIds: readonly unknown[]) => ({
  type: 'result',
  value: {
    answerKind: 'grounded',
    supportingEvidenceIds,
    answer: {
      observations: observation,
      explanations: '기록만으로 원인을 판단하기 어려워요.',
      evidence: '저장된 증상과 수면 기록이 근거예요.',
      unknowns: '증상의 원인은 확인되지 않았어요.',
      nextSteps: '다음 진료에서 기록을 함께 확인해 보세요.',
    },
  },
});

function complete(envelope: unknown, structured = true): LanguageModelResponse {
  return {
    text: JSON.stringify(envelope),
    // Exercise invalid native payloads without serializing away own undefined.
    ...(structured && { structuredOutput: envelope as JsonValue }),
    toolCalls: [],
    finishReason: 'complete',
  };
}

test.each([
  'absent_with_exact_aliases',
  'valid_outer',
  'own_undefined',
  'own_null',
  'own_string',
  'own_empty',
  'own_mismatch',
  'unknown_alias',
  'duplicated_alias',
  'empty_support',
  'missing_support',
  'extra_envelope_field',
  'bad_body',
  'unstructured',
  'provider_denied',
  'retired',
] as const)(
  'owned Overview Disease correction retains the stock evidence boundary (%s)',
  async mode => {
    let calls = 0;
    let terminal:
      Awaited<ReturnType<typeof runRagConversationTurn>> | undefined;
    stockConversationTemplateTransport(
      'apple',
      () => 'possibilities',
      request => {
        const wire = JSON.stringify([request.messages, request.responseFormat]);
        if (!wire.includes(symptom) || !wire.includes(sleep))
          throw new Error('Expected exact owned named evidence');
        expect(request.responseFormat).toBeDefined();
        expect(
          request.messages.some(message => message.role === 'assistant'),
        ).toBe(false);
        calls++;
        if (calls === 1) {
          // A valid inner list alone never upgrades the first response.
          return complete(result([sleep, symptom]));
        }
        const both = result([sleep, symptom]);
        switch (mode) {
          case 'absent_with_exact_aliases':
          case 'retired':
            return complete(both);
          case 'valid_outer':
            return complete({ ...both, citations: [sleep, symptom] });
          case 'own_undefined':
            return complete({ ...both, citations: undefined });
          case 'own_null':
            return complete({ ...both, citations: null });
          case 'own_string':
            return complete({ ...both, citations: symptom });
          case 'own_empty':
            return complete({ ...both, citations: [] });
          case 'own_mismatch':
            return complete({ ...both, citations: [symptom] });
          case 'unknown_alias':
            expect(wire).not.toContain(unoffered);
            return complete(result([symptom, unoffered]));
          case 'duplicated_alias':
            return complete(result([symptom, symptom]));
          case 'empty_support':
            return complete(result([]));
          case 'missing_support': {
            const { answer, answerKind } = both.value;
            return complete({ type: 'result', value: { answer, answerKind } });
          }
          case 'extra_envelope_field':
            return complete({ ...both, extra: true });
          case 'bad_body':
            return complete({
              ...both,
              value: {
                ...both.value,
                answer: { ...both.value.answer, evidence: ' ' },
              },
            });
          case 'unstructured':
            return complete(both, false);
          case 'provider_denied':
            return {
              text: '',
              toolCalls: [],
              finishReason: 'content_filtered',
            };
        }
      },
    );
    jest
      .mocked(appleFoundationModelsNativeBridge.getAvailability)
      .mockResolvedValue({
        status: 'available',
        contextWindowTokens: 8192,
        nativeContextAdmission: true,
      });
    jest
      .spyOn(appleContextTokenCounter, 'countPieces')
      .mockImplementation(async pieces => pieces.map(() => 10));
    const feature = await mountPossibilityFollowUpFeature(
      async (options, invocation) => {
        terminal = await runRagConversationTurn(
          {
            ...options,
            workflow: {
              ...options.workflow,
              revalidateEvidence: async (...args) =>
                !(mode === 'retired' && calls >= 2) &&
                options.workflow.revalidateEvidence(...args),
            },
          },
          invocation,
        );
        return terminal;
      },
      true,
    );
    try {
      await feature.mount();
      const cta = await screen.findByTestId('overview-create-possibility');
      await waitFor(() => expect(cta).toBeEnabled());
      await fireEvent.press(cta);
      const succeeds =
        mode === 'absent_with_exact_aliases' || mode === 'valid_outer';
      // These answers fail for a new reason, so one more correction runs. The
      // same answer again adds nothing and ends the run.
      const expectedCalls = ['own_empty', 'own_mismatch', 'bad_body'].includes(
        mode,
      )
        ? 3
        : 2;
      await waitFor(() =>
        expect({ calls, terminal: terminal?.status }).toEqual({
          calls: expectedCalls,
          terminal: succeeds ? 'answer' : 'failure',
        }),
      );
      await waitFor(async () =>
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          succeeds ? 1 : 0,
        ),
      );
      expect(calls).toBe(expectedCalls);
      if (succeeds) {
        expect(terminal).toMatchObject({
          answer: expect.stringContaining(observation),
        });
        const [completion] = await feature.storage().listCompletionIdentities();
        const saved = await feature.storage().read(completion!.messageId);
        expect(saved?.possibilityOriginal?.version).toBe(1);
        expect(saved?.answer).toContain(observation);
        const exactCitations = [
          expect.objectContaining({
            sourceKind: 'personal_record',
            locator: expect.objectContaining({ topic: 'sleep' }),
          }),
          expect.objectContaining({
            sourceKind: 'personal_record',
            locator: expect.objectContaining({ topic: 'symptoms' }),
          }),
        ];
        expect(saved?.citations).toEqual(exactCitations);
        await feature.reopen();
        expect(await feature.storage().read(completion!.messageId)).toEqual(
          saved,
        );
        expect(calls).toBe(2);
      }
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
