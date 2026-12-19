import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/ownedMemoryDatabase';
import '../../../../test-support/mocks/safeArea';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { appleContextTokenCounter } from '../../../providers/apple/contextTokenCounter';
import { appleFoundationModelsNativeBridge } from '../../../providers/apple/nativeBridge';
import { runRagConversationTurn } from '../../../ragConversation/service';
import {
  freshRoutedPossibilityVersion,
  routedRecoveredCitationOverviewVersion,
} from '../../../ragConversation/routedPossibilityVersions';
import { mountPossibilityFollowUpFeature } from '../testSupport/possibilityFollowUpRoutingFixture';
import { stockConversationTemplateTransport } from '../testSupport/stockConversationTemplateTransport';
jest.mock('../consultedPossibilityBuild', () => ({
  consultedPossibilityBuildEnabled: () => false,
}));
registerOverviewNativeSceneFixture();
test.each([
  'fits',
  'overflow',
  'unknown_counter',
  'unknown_counter_sdk_limit',
  'refusal',
  'missing_then_valid',
  'foreign',
  'body_leak',
  'invalid_body',
  'retired',
  'opaque_source',
] as const)(
  'owned report binds independent typed IDs without modifying prose or retries (%s)',
  async mode => {
    let finals = 0;
    let terminal:
      Awaited<ReturnType<typeof runRagConversationTurn>> | undefined;
    const schemas: string[] = [];
    const failures = new Set(
      'foreign retired body_leak invalid_body refusal unknown_counter_sdk_limit'.split(
        ' ',
      ),
    );
    stockConversationTemplateTransport(
      'apple',
      () => 'possibilities',
      request => {
        expect(request.responseFormat?.name).not.toBe('staged_read_selection');
        expect(
          request.tools?.some(tool => tool.name === 'local-health-context'),
        ).not.toBe(true);
        for (const message of request.messages) {
          if (
            message.role !== 'user' ||
            typeof message.content !== 'string' ||
            !message.content.startsWith('{')
          )
            continue;
          const evidence = JSON.parse(message.content).evidence as
            Array<{ evidenceId: string; content: unknown }> | undefined;
          if (!evidence?.length) continue;
          expect(JSON.stringify(evidence)).toContain('observedAsleepSeconds');
          const symptom = evidence.find(row =>
            JSON.stringify(row.content).includes('합성 증상'),
          );
          expect(symptom).toBeDefined();
          const promptText = request.messages
            .flatMap(promptMessage =>
              (promptMessage.role === 'system' ||
                promptMessage.role === 'user') &&
              typeof promptMessage.content === 'string'
                ? [promptMessage.content]
                : [],
            )
            .join(' ');
          expect(promptText).toContain(
            'value.supportingEvidenceIds and in outer citations',
          );
          expect(promptText).not.toContain(
            'Put unique supplied evidence IDs only in citations, never in report prose.',
          );
          const wire = serializeAppleRequest({
            messages: request.messages,
            responseFormat: request.responseFormat,
          });
          expect(Boolean(wire.schema)).toBe(mode !== 'overflow');
          if (wire.schema) {
            const schema = JSON.stringify(wire.schema);
            expect(schema).toContain('supportingEvidenceIds');
            schemas.push(schema);
          }
          finals++;
          if (mode === 'unknown_counter_sdk_limit')
            throw Object.assign(new Error(), {
              code: 'CONTEXT_LIMIT_EXCEEDED',
            });
          if (mode === 'refusal')
            return {
              text: '',
              toolCalls: [],
              finishReason: 'content_filtered',
            };
          const id = symptom!.evidenceId;
          const projected = mode !== 'opaque_source';
          expect(id).toMatch(projected ? /^〈증상 기록〉$/ : /^e[0-9]+$/);
          const providerWire = JSON.stringify([
            request.messages,
            request.responseFormat,
          ]);
          if (projected) {
            expect(providerWire).not.toMatch(/"(?:e|s|sr|er)[0-9]+"/);
            expect(providerWire).toContain('〈수면 기록〉');
          } else {
            expect(providerWire).toContain('합성 증상 e5');
            expect(providerWire).not.toContain('exact supplied display labels');
          }
          expect(request.messages.some(m => m.role === 'assistant')).toBe(
            false,
          );
          const response = {
            type: 'result',
            value: {
              answerKind: 'grounded',
              ...(mode === 'missing_then_valid' && finals === 1
                ? {}
                : {
                    supportingEvidenceIds: [
                      mode === 'foreign' ? 'e-foreign-test' : id,
                    ],
                  }),
              answer: {
                observations:
                  mode === 'body_leak'
                    ? '〈수면 기록〉 에 합성 증상이 있어요.'
                    : mode === 'fits'
                      ? '합성 증상 기록 1건이 있어요. 〈증상 기록〉을 확인했어요.'
                      : '합성 증상이 기록되었어요.',
                explanations: '기록만으로 원인을 판단하기 어려워요.',
                evidence: '저장된 증상 기록이 근거예요.',
                unknowns:
                  mode === 'invalid_body'
                    ? ' '
                    : '증상의 원인은 확인되지 않았어요.',
                nextSteps: '다음 진료에서 증상 기록을 함께 확인해 보세요.',
              },
            },
            citations: [id],
          };
          return {
            text: JSON.stringify(response),
            structuredOutput: response,
            toolCalls: [],
            finishReason: 'complete',
          };
        }
        return {
          text: '기록을 확인할게요.',
          toolCalls: [],
          finishReason: 'complete',
        };
      },
    );
    jest
      .mocked(appleFoundationModelsNativeBridge.getAvailability)
      .mockResolvedValue({
        status: 'available',
        contextWindowTokens: 8192,
        nativeContextAdmission: true,
      });
    const original = appleContextTokenCounter.requestPieces;
    jest
      .spyOn(appleContextTokenCounter, 'requestPieces')
      .mockImplementation(request =>
        original(request).map(piece =>
          piece.kind === 'schema'
            ? {
                ...piece,
                value: {
                  testNativeCacheNamespace: mode,
                  realSchema: piece.value,
                },
              }
            : piece,
        ),
      );
    jest
      .spyOn(appleContextTokenCounter, 'countPieces')
      .mockImplementation(async inputs =>
        inputs.map(piece => {
          if (piece.kind !== 'schema') return 10;
          if (mode.startsWith('unknown_counter'))
            throw new Error('synthetic token counter unavailable');
          return mode === 'overflow' ? 8190 : 10;
        }),
      );
    const feature = await mountPossibilityFollowUpFeature(
      async (options, invocation) => {
        expect(freshRoutedPossibilityVersion('82', options)).toBe(
          routedRecoveredCitationOverviewVersion,
        );
        terminal = await runRagConversationTurn(
          {
            ...options,
            workflow: {
              ...options.workflow,
              revalidateEvidence: async (...args) => {
                if (mode === 'retired' && finals > 0) return false;
                return options.workflow.revalidateEvidence(...args);
              },
            },
          },
          invocation,
        );
        return terminal;
      },
      mode === 'opaque_source' ? 'opaque-source' : true,
    );
    try {
      await feature.mount();
      const cta = await screen.findByTestId('overview-create-possibility');
      await waitFor(() => expect(cta).toBeEnabled());
      await fireEvent.press(cta);
      const failure = failures.has(mode);
      await waitFor(() =>
        expect(terminal?.status).toBe(failure ? 'failure' : 'answer'),
      );
      await waitFor(async () =>
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          failure ? 0 : 1,
        ),
      );
      expect(finals).toBe(
        mode === 'missing_then_valid' || mode === 'invalid_body' ? 2 : 1,
      );
      if (mode.startsWith('unknown_counter')) expect(schemas).toHaveLength(1);
      if (mode === 'unknown_counter_sdk_limit')
        expect(terminal).toMatchObject({ kind: 'provider_context_limit' });
      if (mode === 'fits')
        expect(terminal).toMatchObject({
          answer: expect.stringContaining(
            '합성 증상 기록 1건이 있어요. 〈증상 기록〉을 확인했어요.',
          ),
        });
      if (schemas.length === 2) expect(schemas[1]).toBe(schemas[0]);
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
