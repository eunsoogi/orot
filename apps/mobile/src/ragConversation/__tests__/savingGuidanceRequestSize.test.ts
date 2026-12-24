import { installNativeModule } from '../../../test-support/installNativeModule';
import type { AppleNativeRequest } from '../../providers/apple/schema';
import { nativeLikeTokens } from '../../providers/apple/testSupport/nativeLikeTokenCounter';
import { savingGuidance } from '../savingGuidanceTask';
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

const { appendFileSync } = require('node:fs');
const sizeLog: string | undefined =
  require('node:process').env.REQUEST_SIZE_LOG;
const onDeviceWindow = 8192;

/** Synthetic tokens of the parts that the on-device session receives. */
function size({
  instructions,
  nativeToolInstructions,
  prompt,
  nativeTools,
  nativeResponseSchema,
}: AppleNativeRequest) {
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
      .split(' ' + savingGuidance)
      .join(''),
  );

test('every on-device request that fitted the window still fits it with the guidance', async () => {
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
        await runAppleTurn(services, scenario, 1);
        const guided = payloads.filter(payload =>
          payload.instructions.includes(savingGuidance),
        );
        expect(guided.length).toBeGreaterThan(0);
        for (const payload of guided) {
          const before = size(withoutGuidance(payload));
          const after = size(payload);
          if (sizeLog)
            appendFileSync(
              sizeLog,
              JSON.stringify({ scenario: scenario.id, before, after }) + '\n',
            );
          expect(after).toBeGreaterThan(before);
          if (before <= onDeviceWindow)
            expect(after).toBeLessThanOrEqual(onDeviceWindow);
        }
      }
    });
  } finally {
    restore();
  }
});
