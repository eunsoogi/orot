import { installNativeModule } from '../../../test-support/installNativeModule';
import type { AppleNativeRequest } from '../../providers/apple/schema';
import { changesGuidance } from '../conversationChangesTask';
import { createAppleTurnNativeModule } from '../testSupport/appleConversationTurns/appleTurnNativeModule';
import { APPLE_TURN_SCENARIOS } from '../testSupport/appleConversationTurns/appleTurnScenarios';
import { scriptedTransport } from '../testSupport/appleConversationTurns/appleTurnScriptedTransport';

// Same provenance hook as the host benchmark: only the app's serializer output is admitted.
jest.mock('../../providers/apple/serializeRequest', () => {
  const actual = jest.requireActual('../../providers/apple/serializeRequest');
  const { trackAppleSerializer } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnNativeModule',
  );
  return trackAppleSerializer(actual);
});
jest.setTimeout(120_000);

/** Synthetic tokens of the parts that the on-device session receives. */
function size({
  instructions,
  nativeToolInstructions,
  prompt,
  nativeTools,
  nativeResponseSchema,
}: AppleNativeRequest) {
  // It imports the app bridge, so load it after the native module is installed.
  const { nativeLikeTokens } =
    require('../../providers/apple/testSupport/nativeLikeTokenCounter') as typeof import('../../providers/apple/testSupport/nativeLikeTokenCounter');
  return [
    // The session sends a tool inventory once, as its tools.
    nativeToolInstructions ?? instructions,
    prompt,
    nativeTools.length ? JSON.stringify(nativeTools) : '',
    nativeResponseSchema ? JSON.stringify(nativeResponseSchema) : '',
  ].reduce((total, part) => total + nativeLikeTokens(part), 0);
}
const withoutGuidance = (request: AppleNativeRequest): AppleNativeRequest =>
  JSON.parse(
    JSON.stringify(request)
      .split(' ' + changesGuidance)
      .join(''),
  );

test('the text about memories costs every on-device request at most three percent of its window', async () => {
  const { transport, payloads } = scriptedTransport();
  const native = createAppleTurnNativeModule(transport);
  const restore = installNativeModule(
    'AppleFoundationModelsModule',
    native.module,
  );
  try {
    // The shipping bridge reads the native module when it loads, so load it now.
    const { appleTurnServices, runAppleTurn } =
      require('../testSupport/appleConversationTurns/appleTurnRun') as typeof import('../testSupport/appleConversationTurns/appleTurnRun');
    const { withSyntheticHealthDatabase } =
      require('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency') as typeof import('../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency');
    await withSyntheticHealthDatabase(30, async database => {
      const services = await appleTurnServices(database);
      for (const scenario of APPLE_TURN_SCENARIOS) {
        payloads.splice(0);
        const { status } = await runAppleTurn(services, scenario, 1);
        expect(status).toBe('answer');
        const guided = payloads.filter(payload =>
          payload.instructions.includes(changesGuidance),
        );
        expect(guided.length).toBeGreaterThan(0);
        for (const payload of guided) {
          const before = size(withoutGuidance(payload));
          const after = size(payload);
          expect(after).toBeGreaterThan(before);
          // Three percent of the 8,192-token window.
          expect(after - before).toBeLessThanOrEqual(245);
        }
      }
    });
  } finally {
    restore();
  }
});
