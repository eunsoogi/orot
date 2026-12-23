import { installNativeModule } from '../../../test-support/installNativeModule';
import { installAppleTurnAcceptanceObservers } from '../testSupport/appleConversationTurns/appleTurnAnswerMocks';
import {
  findFirstHealthAnswerGeneration,
  firstHealthAnswerInstructions,
  healthContextOnlyBenchmarkRunner,
} from '../testSupport/appleConversationTurns/appleTurnHealthInstructions';
import { APPLE_TURN_SCENARIOS } from '../testSupport/appleConversationTurns/appleTurnScenarios';
import { createAppleTurnNativeModule } from '../testSupport/appleConversationTurns/appleTurnNativeModule';
import { scriptedTransport } from '../testSupport/appleConversationTurns/appleTurnScriptedTransport';

jest.mock('../../providers/apple/serializeRequest', () => {
  const actual = jest.requireActual('../../providers/apple/serializeRequest');
  const { trackAppleSerializer } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnNativeModule',
  );
  return trackAppleSerializer(actual);
});
jest.setTimeout(120_000);
installAppleTurnAcceptanceObservers();

const onlyHealth = ['local-health-context'] as const;

test('only an app-accepted canonical health answer can contribute to instruction counts', async () => {
  let answerKind: 'conversation' | 'invalid' = 'conversation';
  const { transport } = scriptedTransport(() => answerKind);
  const native = createAppleTurnNativeModule(transport);
  const restore = installNativeModule(
    'AppleFoundationModelsModule',
    native.module,
  );
  try {
    const { appleTurnServices, runAppleTurn } =
      require('../testSupport/appleConversationTurns/appleTurnRun') as typeof import('../testSupport/appleConversationTurns/appleTurnRun');
    const { runRagConversationTurn } =
      require('../service') as typeof import('../service');
    const { openMigratedMemoryDatabase } =
      require('../../../test-support/withMigratedDatabase') as typeof import('../../../test-support/withMigratedDatabase');
    const db = await openMigratedMemoryDatabase();
    try {
      const services = await appleTurnServices(
        db.database,
        healthContextOnlyBenchmarkRunner(runRagConversationTurn),
      );
      const question = APPLE_TURN_SCENARIOS.find(
        s => s.id === 'health-lookup',
      )!;
      const outcome = await runAppleTurn(services, question, 1);
      expect(outcome).toMatchObject({
        status: 'answer',
        validatedAnswerKind: 'conversation',
      });
      const generations = await transport.drain();
      const requests = native.peek();
      expect(requests.find(r => r.stage === 'answer')?.tools).toEqual(
        onlyHealth,
      );
      const selected = findFirstHealthAnswerGeneration({
        bridge: requests,
        generations,
      });
      expect(selected.status).toBe('selected');
      if (selected.status !== 'selected')
        throw new Error(
          'No synthetic health-only answer request was measured.',
        );
      expect(
        native.source(selected.request.requestId)?.tools?.map(t => t.name),
      ).toEqual(onlyHealth);
      // Scripted transport tokens are never treated as a verified SDK count.
      expect(
        firstHealthAnswerInstructions(
          {
            bridge: requests,
            generations,
          },
          undefined,
          outcome,
        ),
      ).toEqual({ status: 'unmeasured', reason: 'native_unverified' });
      // A synthetic count-object receipt tests attribution, not Apple token use.
      expect(
        firstHealthAnswerInstructions(
          { bridge: requests, generations },
          selected.generation,
          outcome,
        ),
      ).toMatchObject({ status: 'measured', answerKind: 'conversation' });
      native.take();
      answerKind = 'invalid';
      const invalid = await runAppleTurn(services, question, 2);
      expect(invalid.status).toBe('failure:validation_failed');
      expect(invalid.validatedAnswerKind).toBeUndefined();
      const replied = {
        bridge: native.peek(),
        generations: await transport.drain(),
      };
      const completed = replied.bridge.filter(
        request => request.stage === 'answer' && request.outcome === 'complete',
      );
      expect(completed.length).toBeGreaterThan(0);
      expect(completed[0]?.tools).toEqual(onlyHealth);
      const first = replied.generations.find(
        generation => generation.bridgeRequestId === completed[0]?.requestId,
      );
      expect(first).toBeDefined();
      expect(firstHealthAnswerInstructions(replied, first, invalid)).toEqual({
        status: 'unmeasured',
        reason: 'app_not_accepted',
      });
      expect(native.rejected()).toEqual([]);
    } finally {
      db.close();
    }
  } finally {
    restore();
  }
});
