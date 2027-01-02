import { installNativeModule } from '../../../test-support/installNativeModule';
import { installAppleTurnAcceptanceObservers } from '../testSupport/appleConversationTurns/appleTurnAnswerMocks';
import {
  findFirstHealthAnswerGeneration,
  firstHealthAnswerInstructions,
  healthContextOnlyBenchmarkRunner,
} from '../testSupport/appleConversationTurns/appleTurnHealthInstructions';
import { healthInstructionDiagnostics } from '../testSupport/appleConversationTurns/appleTurnHealthInstructionDiagnostics';
import { APPLE_TURN_SCENARIOS } from '../testSupport/appleConversationTurns/appleTurnScenarios';
import {
  createAppleTurnNativeModule,
  trackAppleSerializer,
} from '../testSupport/appleConversationTurns/appleTurnNativeModule';
import { scriptedTransport } from '../testSupport/appleConversationTurns/appleTurnScriptedTransport';
import { shiftedClock } from '../testSupport/appleConversationTurns/appleTurnBenchSupport';
import { SYNTHETIC_HEALTH_END_AT } from '../../healthEvidence/healthContext/testSupport/healthToolLatency/syntheticHealthShapes';

// Install the same observers before loading the stock app workflow. Separate
// this from the direct-answer fixture so the provider never reuses its module.
jest.doMock('../../providers/apple/serializeRequest', () =>
  trackAppleSerializer(
    jest.requireActual('../../providers/apple/serializeRequest'),
  ),
);
installAppleTurnAcceptanceObservers();
jest.setTimeout(120_000);
const onlyHealth = ['local-health-context'] as const;

test('the stock accepted health lookup graph measures its first actual serialized request, not the continuation', async () => {
  const { transport } = scriptedTransport();
  const stream = transport.stream.bind(transport);
  let healthCallId: string | undefined;
  transport.stream = (payload, id, emit) => {
    const structured = Boolean(payload.nativeResponseSchema);
    const isHealth = payload.nativeTools.some(
      tool => tool.name === onlyHealth[0],
    );
    // Sizing can remove offers after the checked call; use its actual receipt.
    const calls = payload.nativeToolCalls.filter(
      call => call.id === healthCallId && call.name === onlyHealth[0],
    );
    const receipts = payload.nativeToolResults.filter(
      receipt => receipt.toolCallId === healthCallId,
    );
    const linked = calls.length === 1 && receipts.length === 1;
    if (!structured || (!isHealth && !linked)) return stream(payload, id, emit);
    const result = (linked ? receipts[0]?.result : undefined) as
      { evidenceIds?: string[] } | undefined;
    stream(payload, id, packet => {
      if (packet.type !== 'completed') return;
      if (!result) {
        if (healthCallId) throw Error('Missing exact synthetic lookup receipt');
        healthCallId = id + '-health';
        const period = payload.nativeTools[0]?.parameters;
        const guided =
          period?.kind === 'object' &&
          period.properties.some(property => property.name === 'period');
        return emit({
          type: 'completed',
          response: {
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: healthCallId,
                name: onlyHealth[0],
                arguments: {
                  ...(guided
                    ? {
                        period: {
                          mode: 'duration',
                          recent: { count: 2, unit: 'weeks' },
                        },
                      }
                    : { days: 14 }),
                  topics: ['sleep'],
                },
              },
            ],
          },
        });
      }
      expect(calls).toHaveLength(1);
      expect(receipts).toHaveLength(1);
      const evidenceIds = result.evidenceIds;
      if (!evidenceIds?.length)
        throw Error('Missing checked synthetic evidence');
      const answer = {
        type: 'result',
        value: {
          answerKind: 'grounded',
          answer: '저장된 수면 기록을 확인했어요.',
          a2uiFrames: [],
        },
        citations: evidenceIds,
      };
      emit({
        type: 'completed',
        response: {
          text: JSON.stringify(answer),
          toolCalls: [],
          finishReason: 'complete',
          structuredOutput: answer,
        },
      });
    });
  };
  const native = createAppleTurnNativeModule(transport);
  const restore = installNativeModule(
    'AppleFoundationModelsModule',
    native.module,
  );
  const restoreClock = shiftedClock(
    Date.parse(SYNTHETIC_HEALTH_END_AT) + 3 * 3_600_000,
  );
  try {
    const { appleTurnServices, runAppleTurn } =
      require('../testSupport/appleConversationTurns/appleTurnRun') as typeof import('../testSupport/appleConversationTurns/appleTurnRun');
    const { runRagConversationTurn } =
      require('../service') as typeof import('../service');
    const { withSyntheticHealthDatabase } =
      require('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency') as typeof import('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency');
    await withSyntheticHealthDatabase(30, async database => {
      const services = await appleTurnServices(
        database,
        healthContextOnlyBenchmarkRunner(runRagConversationTurn),
      );
      const scenario = APPLE_TURN_SCENARIOS.find(
        item => item.id === 'health-lookup',
      )!;
      const outcome = await runAppleTurn(services, scenario, 1);
      const bridge = native.peek();
      const generations = await transport.drain();
      expect({
        status: outcome.status,
        kind: outcome.validatedAnswerKind,
        answerRequests: bridge
          .filter(r => r.stage.startsWith('answer'))
          .map(r => [r.stage, r.outcome]),
      }).toEqual({
        status: 'answer',
        kind: 'grounded',
        answerRequests: [
          ['answer', 'tool_calls'],
          ['answer_after_lookup', 'complete'],
        ],
      });
      const first = bridge.find(request => request.stage === 'answer')!;
      expect(first.tools).toEqual(onlyHealth);
      expect(first.calledTools).toEqual(onlyHealth);
      const selected = findFirstHealthAnswerGeneration({ bridge, generations });
      expect(selected).toMatchObject({ status: 'selected', request: first });
      if (selected.status !== 'selected') return;
      expect(
        native.source(first.requestId)?.tools?.map(tool => tool.name),
      ).toEqual(onlyHealth);
      // This uses the synthetic generation object only to prove attribution.
      expect(
        firstHealthAnswerInstructions(
          { bridge, generations },
          undefined,
          outcome,
        ),
      ).toMatchObject({ status: 'unmeasured', reason: 'native_unverified' });
      expect(
        firstHealthAnswerInstructions(
          { bridge, generations },
          selected.generation,
          outcome,
        ),
      ).toMatchObject({
        status: 'measured',
        stage: 'answer',
        answerKind: 'grounded',
      });
      // Synthetic transport proves mapping only, never an actual SDK count.
      const terminal = bridge.find(r => r.stage === 'answer_after_lookup')!;
      const final = generations.find(
        g => g.bridgeRequestId === terminal.requestId,
      )!;
      const diagnostic = healthInstructionDiagnostics(
        { bridge, generations },
        selected,
        true,
        selected.generation,
      );
      expect(diagnostic).toMatchObject({
        selection: {
          status: 'selected',
          firstRequestOrdinal: bridge.indexOf(first) + 1,
          firstGenerationIndex: selected.generation.index,
          terminalRequestOrdinal: bridge.indexOf(terminal) + 1,
          terminalGenerationIndex: final.index,
        },
        nativeCountVerification: 'verified_first_generation',
        generations: expect.arrayContaining([
          expect.objectContaining({
            index: final.index,
            requestOrdinals: [bridge.indexOf(terminal) + 1],
            sdkInstructions: final.nativeTokens.instructions,
          }),
        ]),
      });
      expect(
        healthInstructionDiagnostics(
          { bridge, generations },
          selected,
          false,
          undefined,
        ).nativeCountVerification,
      ).toBe('not_attempted');
      const ambiguous = {
        bridge,
        generations: [
          ...generations,
          { ...final, index: final.index + 1, bridgeRequestId: 'foreign' },
        ],
      };
      const rejected = findFirstHealthAnswerGeneration(ambiguous);
      expect(
        healthInstructionDiagnostics(ambiguous, rejected, false, undefined),
      ).toMatchObject({
        selection: {
          status: 'unmeasured',
          reason: 'ambiguous_generation',
        },
        nativeCountVerification: 'not_attempted',
        generations: expect.arrayContaining([
          expect.objectContaining({
            index: final.index + 1,
            requestOrdinals: [],
          }),
        ]),
      });
      expect(native.rejected()).toEqual([]);
    });
  } finally {
    restoreClock();
    restore();
  }
});
